// Commands, bulk jobs and file uploads (web: /jobs, /api/commands, /api/files).
import { and, asc, count, desc, eq, inArray, isNotNull, sql as dsql, type SQL } from 'drizzle-orm';
import { isJobStatus, type JobStatus } from '../../src/lib/components/jobs/status';
import { commandKinds, type CommandKind } from '../../src/lib/protocol';
import { MAX_FILE_BYTES } from '../../src/lib/server/core/file-store';
import type { JobTarget } from '../../src/lib/server/db/schema';
import {
	argsSummary,
	auditTargetOf,
	createCommands,
	files,
	privilegedKinds,
	retryArgs
} from './commands';
import { audit, can, control, db, requireAction, schema, type Scope } from './context';
import { asInput, fail, schoolWhere, uuidList } from './http';
import { PAGE_SIZE, pageParam, releaseOptions, scriptOptions } from './queries';
import { route, type Ctx, type Route } from './router';

const { command, device, job, school, user } = schema;
const num = (expr: SQL) => dsql<number>`${expr}`.mapWith(Number);

const jobCounts = {
	total: num(dsql`count(*)`),
	succeeded: num(dsql`count(*) filter (where ${command.status} = 'succeeded')`),
	failed: num(dsql`count(*) filter (where ${command.status} in ('failed', 'expired'))`),
	cancelled: num(dsql`count(*) filter (where ${command.status} = 'cancelled')`),
	pending: num(dsql`count(*) filter (where ${command.status} in ('queued', 'sent', 'acked'))`)
};

/** Kinds a person may send: schedules are pushed by the server itself, never by hand. */
export function sendableKinds(scope: Scope): CommandKind[] {
	return commandKinds.filter(
		(k) =>
			k !== 'set_power_schedule' && (!privilegedKinds.includes(k) || can(scope, 'manage_software'))
	);
}

export function requireKind(scope: Scope, value: unknown): CommandKind {
	const kind = value as CommandKind;
	if (!commandKinds.includes(kind) || kind === 'set_power_schedule') fail(400, 'invalid_kind');
	if (privilegedKinds.includes(kind)) requireAction(scope, 'manage_software');
	return kind;
}

async function options({ scope }: Ctx) {
	const [scripts, releases] = await Promise.all([scriptOptions(scope), releaseOptions()]);
	return { kinds: sendableKinds(scope), scripts, releases, maxFileBytes: MAX_FILE_BYTES };
}

async function send({ scope, ip, input }: Ctx) {
	const kind = requireKind(scope, input.kind);
	const raw = asInput(input.target);
	const target: JobTarget = {};
	for (const key of ['schoolIds', 'roomIds', 'groupIds', 'deviceIds'] as const) {
		const ids = uuidList(raw[key], 10_000);
		if (ids.length) target[key] = ids;
	}
	const name = typeof input.name === 'string' ? input.name.slice(0, 200) : undefined;
	const result = await createCommands(scope, { kind, args: asInput(input.args), target, name });
	await audit(scope, ip, 'command.create', auditTargetOf(target, result.jobId), {
		kind,
		target,
		count: result.count
	});
	return result;
}

/** Upload a file that is then pushed to boards with `push_file`. */
async function upload({ req }: Ctx) {
	const form = await req.formData().catch(() => null);
	const file = form?.get('file');
	if (!(file instanceof File)) return fail(400, 'file_required');
	if (file.size === 0) fail(400, 'file_empty');
	if (file.size > MAX_FILE_BYTES) fail(413, 'file_too_large');
	const meta = await files.saveFile({
		name: file.name,
		bytes: new Uint8Array(await file.arrayBuffer())
	});
	return { id: meta.id, fileName: meta.fileName, size: meta.size, sha256: meta.sha256 };
}

async function list({ scope, url }: Ctx) {
	const page = pageParam(url);
	const kind = commandKinds.find((k) => k === url.searchParams.get('kind'));
	const status = url.searchParams.get('status');
	// Counted only over the commands that hit boards in the caller's schools.
	const agg = db
		.select({
			jobId: command.jobId,
			total: jobCounts.total.as('total'),
			succeeded: jobCounts.succeeded.as('succeeded'),
			failed: jobCounts.failed.as('failed'),
			cancelled: jobCounts.cancelled.as('cancelled'),
			pending: jobCounts.pending.as('pending'),
			queued: num(dsql`count(*) filter (where ${command.status} = 'queued')`).as('queued')
		})
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.where(and(isNotNull(command.jobId), schoolWhere(scope, device.schoolId)))
		.groupBy(command.jobId)
		.as('agg');
	const states: Record<JobStatus, SQL> = {
		running: dsql`${agg.pending} > 0`,
		cancelled: dsql`${agg.pending} = 0 and ${agg.cancelled} = ${agg.total}`,
		failures: dsql`${agg.pending} = 0 and ${agg.failed} > 0`,
		completed: dsql`${agg.pending} = 0 and ${agg.failed} = 0 and ${agg.cancelled} < ${agg.total}`
	};
	const jobsIn = (state: SQL) => num(dsql`count(*) filter (where ${state})`);
	const where = and(
		kind ? eq(job.kind, kind) : undefined,
		isJobStatus(status) ? states[status] : undefined,
		url.searchParams.get('mine') === '1' ? eq(job.createdBy, scope.userId) : undefined
	);
	const [[strip], [total], rows] = await Promise.all([
		db
			.select({
				running: jobsIn(states.running),
				failures: jobsIn(states.failures),
				completed: jobsIn(states.completed),
				/** Single commands no board has picked up yet. */
				waiting: num(dsql`coalesce(sum(${agg.queued}), 0)`)
			})
			.from(agg),
		db.select({ n: count() }).from(job).innerJoin(agg, eq(agg.jobId, job.id)).where(where),
		db
			.select({
				id: job.id,
				name: job.name,
				kind: job.kind,
				createdAt: job.createdAt,
				createdBy: user.name,
				total: agg.total,
				succeeded: agg.succeeded,
				failed: agg.failed,
				cancelled: agg.cancelled,
				pending: agg.pending
			})
			.from(job)
			.innerJoin(agg, eq(agg.jobId, job.id))
			.leftJoin(user, eq(user.id, job.createdBy))
			.where(where)
			.orderBy(desc(job.createdAt), desc(job.id))
			.limit(PAGE_SIZE)
			.offset((page - 1) * PAGE_SIZE)
	]);
	return { items: rows, total: total.n, page, pageSize: PAGE_SIZE, strip, kinds: commandKinds };
}

/** Commands of a job on boards the caller may see. */
const visible = (scope: Scope, jobId: string) =>
	and(eq(command.jobId, jobId), schoolWhere(scope, device.schoolId));

async function loadJob(scope: Scope, jobId: string) {
	const [row] = await db
		.select({
			id: job.id,
			name: job.name,
			kind: job.kind,
			args: job.args,
			createdAt: job.createdAt,
			createdBy: user.name,
			...jobCounts
		})
		.from(job)
		.innerJoin(command, eq(command.jobId, job.id))
		.innerJoin(device, eq(device.id, command.deviceId))
		.leftJoin(user, eq(user.id, job.createdBy))
		.where(visible(scope, jobId))
		.groupBy(job.id, user.name);
	return row ?? fail(404, 'not_found');
}

async function detail({ scope, p }: Ctx) {
	const { args, ...row } = await loadJob(scope, p.id);
	// Every board is listed; on large jobs only the output is shortened to keep the reply small.
	const outputLimit = row.total > 100 ? 400 : 4000;
	const commands = await db
		.select({
			id: command.id,
			deviceId: device.id,
			deviceName: device.name,
			schoolName: school.name,
			kind: command.kind,
			status: command.status,
			progress: command.progress,
			progressMessage: command.progressMessage,
			output: dsql<string | null>`left(${command.result}->>'output', ${outputLimit}::int)`,
			error: dsql<string | null>`left(${command.result}->>'error', 1000)`,
			createdAt: command.createdAt,
			finishedAt: command.finishedAt
		})
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.innerJoin(school, eq(school.id, device.schoolId))
		.where(visible(scope, row.id))
		.orderBy(asc(device.name), asc(device.id));
	// The raw arguments may hold a script body or a signed link; send only the readable summary.
	return { job: { ...row, summary: argsSummary(row.kind, args) }, commands };
}

/** New job, same kind and arguments, targeting only the boards that failed or expired. */
async function retry({ scope, ip, p }: Ctx) {
	const src = await loadJob(scope, p.id);
	const kind = requireKind(scope, src.kind);
	const failed = await db
		.selectDistinct({ id: command.deviceId })
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.where(and(visible(scope, src.id), inArray(command.status, ['failed', 'expired'])));
	if (failed.length === 0) fail(400, 'nothing');
	const result = await createCommands(scope, {
		kind,
		args: retryArgs(kind, src.args),
		target: { deviceIds: failed.map((f) => f.id) },
		name: src.name
	});
	await audit(
		scope,
		ip,
		'job.retry',
		{ type: 'job', id: result.jobId ?? src.id },
		{ sourceJobId: src.id, kind, count: result.count }
	);
	return result;
}

/** Cancel everything not yet running: queued/sent → cancelled, and tell the gateway. */
async function cancel({ scope, ip, p }: Ctx) {
	const src = await loadJob(scope, p.id);
	const inScope = scope.schoolIds
		? inArray(
				command.deviceId,
				db.select({ id: device.id }).from(device).where(schoolWhere(scope, device.schoolId))
			)
		: undefined;
	const cancelled = await db
		.update(command)
		.set({ status: 'cancelled', finishedAt: new Date() })
		.where(and(eq(command.jobId, src.id), inArray(command.status, ['queued', 'sent']), inScope))
		.returning({ id: command.id, deviceId: command.deviceId });
	if (cancelled.length === 0) fail(400, 'nothing');
	await Promise.all(
		cancelled.map((c) => control({ type: 'cancel', commandId: c.id, deviceId: c.deviceId }))
	);
	await audit(scope, ip, 'job.cancel', { type: 'job', id: src.id }, { count: cancelled.length });
	return { cancelled: cancelled.length, count: cancelled.length };
}

export const jobRoutes: Route[] = [
	route('GET', '/api/v1/commands/options', 'command', options),
	route('POST', '/api/v1/commands', 'command', send),
	route('POST', '/api/v1/files', 'command', upload, { rawBody: true }),
	route('GET', '/api/v1/jobs', 'view', list),
	route('GET', '/api/v1/jobs/:id', 'view', detail),
	route('POST', '/api/v1/jobs/:id/retry', 'command', retry),
	route('POST', '/api/v1/jobs/:id/cancel', 'command', cancel)
];
