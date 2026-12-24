import { error, fail } from '@sveltejs/kit';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { commandKinds, type CommandKind } from '$lib/protocol';
import { emptyCounts, isBucket, statusesOf, type JobCounts } from '$lib/components/jobs/status';
import { audit } from '$lib/server/audit';
import { createCommands, privilegedKinds } from '$lib/server/commands';
import { argsSummary, retryArgs } from '$lib/server/core/command-service';
import { db } from '$lib/server/db';
import { command, commandStatuses, device, job, room, school, user } from '$lib/server/db/schema';
import { authorize, can, schoolFilter, type Scope } from '$lib/server/rbac';
import { control } from '$lib/server/realtime';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 100;
/** Output is trimmed server-side; full logs belong to the board page / collect_logs. */
const OUTPUT_LIMIT = 4000;

type RawStatus = (typeof commandStatuses)[number];

const int = (expr: SQL) => sql<number>`(${expr})::int`;
const countWhere = (cond: SQL) => int(sql`count(*) filter (where ${cond})`);

const uuid = z.string().uuid();

/** Commands of this job on boards the user may see. */
function visible(scope: Scope, jobId: string) {
	return and(eq(command.jobId, jobId), schoolFilter(scope, device.schoolId));
}

async function loadJob(scope: Scope, id: string) {
	if (!uuid.safeParse(id).success) error(404, 'Job not found');
	const [row] = await db
		.select({
			id: job.id,
			name: job.name,
			kind: job.kind,
			args: job.args,
			target: job.target,
			createdAt: job.createdAt,
			creatorName: user.name,
			creatorEmail: user.email
		})
		.from(job)
		.leftJoin(user, eq(user.id, job.createdBy))
		.where(eq(job.id, id));
	if (!row) error(404, 'Job not found');
	// A job is visible if it touches at least one board in the user's schools.
	const [hit] = await db
		.select({ id: command.id })
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.where(visible(scope, id))
		.limit(1);
	if (!hit) error(404, 'Job not found');
	return row;
}

export const load: PageServerLoad = async ({ locals, params, url, depends }) => {
	depends('app:job');
	const scope = authorize(locals, 'view');
	const j = await loadJob(scope, params.id);

	const statusParam = url.searchParams.get('status');
	const bucket = isBucket(statusParam) ? statusParam : null;
	const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);

	const [agg] = await db
		.select({
			total: int(sql`count(*)`),
			succeeded: countWhere(sql`${command.status} = 'succeeded'`),
			failed: countWhere(sql`${command.status} = 'failed'`),
			expired: countWhere(sql`${command.status} = 'expired'`),
			cancelled: countWhere(sql`${command.status} = 'cancelled'`),
			running: countWhere(sql`${command.status} in ('sent', 'acked')`),
			pending: countWhere(sql`${command.status} = 'queued'`),
			cancellable: countWhere(sql`${command.status} in ('queued', 'sent')`),
			firstSent: sql<Date | null>`min(${command.sentAt})`.mapWith(command.sentAt),
			lastFinished: sql<Date | null>`max(${command.finishedAt})`.mapWith(command.finishedAt),
			deadline: sql<Date | null>`max(${command.deadline})`.mapWith(command.deadline)
		})
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.where(visible(scope, j.id));

	const rows = await db
		.select({
			id: command.id,
			status: command.status,
			progress: command.progress,
			progressMessage: command.progressMessage,
			createdAt: command.createdAt,
			sentAt: command.sentAt,
			ackedAt: command.ackedAt,
			finishedAt: command.finishedAt,
			exitCode: sql<number | null>`(${command.result}->>'exitCode')::int`,
			error: sql<string | null>`${command.result}->>'error'`,
			output: sql<string | null>`left(${command.result}->>'output', ${OUTPUT_LIMIT})`,
			deviceId: device.id,
			deviceName: device.name,
			deviceStatus: device.status,
			roomName: room.name,
			block: room.block,
			schoolName: school.name
		})
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.where(
			and(
				visible(scope, j.id),
				bucket ? inArray(command.status, statusesOf(bucket) as RawStatus[]) : undefined
			)
		)
		// Problems first, then by place so a classroom's boards stay together.
		.orderBy(
			sql`case ${command.status} when 'failed' then 0 when 'expired' then 1 when 'acked' then 2 when 'sent' then 3 when 'queued' then 4 else 5 end`,
			asc(school.name),
			asc(room.block),
			asc(room.name),
			asc(device.name)
		)
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);

	const counts: JobCounts = emptyCounts();
	if (agg) for (const k of Object.keys(counts) as (keyof JobCounts)[]) counts[k] = agg[k];
	const { args, ...rest } = j;
	return {
		job: { ...rest, summary: argsSummary(j.kind, args) },
		counts,
		cancellable: agg?.cancellable ?? 0,
		timing: {
			firstSent: agg?.firstSent ?? null,
			lastFinished: agg?.lastFinished ?? null,
			deadline: agg?.deadline ?? null
		},
		rows,
		filter: bucket,
		page,
		pageSize: PAGE_SIZE,
		filteredTotal: bucket ? counts[bucket] : counts.total,
		canCommand: can(scope, 'command'),
		canPrivileged: can(scope, 'manage_software')
	};
};

export const actions: Actions = {
	/** New job, same kind and arguments, targeting only the boards that failed or expired. */
	retry: async (event) => {
		const scope = authorize(event.locals, 'command');
		const src = await loadJob(scope, event.params.id);
		if (!commandKinds.includes(src.kind as CommandKind))
			return fail(400, { error: 'kind' as const });
		const kind = src.kind as CommandKind;
		if (privilegedKinds.includes(kind) && !can(scope, 'manage_software'))
			return fail(403, { error: 'forbidden' as const });

		const failed = await db
			.selectDistinct({ id: command.deviceId })
			.from(command)
			.innerJoin(device, eq(device.id, command.deviceId))
			.where(and(visible(scope, src.id), inArray(command.status, ['failed', 'expired'])));
		if (failed.length === 0) return fail(400, { error: 'nothing' as const });

		const result = await createCommands(scope, {
			kind,
			args: { ...retryArgs(kind, src.args), origin: event.url.origin },
			target: { deviceIds: failed.map((f) => f.id) },
			name: src.name
		});
		await audit(
			event,
			'job.retry',
			result.jobId ? { type: 'job', id: result.jobId } : { type: 'job', id: src.id },
			{ sourceJobId: src.id, kind, count: result.count }
		);
		return { retried: { jobId: result.jobId, count: result.count } };
	},

	/** Cancel everything not yet running: queued/sent → cancelled, and tell the gateway. */
	cancel: async (event) => {
		const scope = authorize(event.locals, 'command');
		const src = await loadJob(scope, event.params.id);

		const scopedDevices = scope.schoolIds
			? inArray(
					command.deviceId,
					db.select({ id: device.id }).from(device).where(schoolFilter(scope, device.schoolId))
				)
			: undefined;
		const cancelled = await db
			.update(command)
			.set({ status: 'cancelled', finishedAt: new Date() })
			.where(
				and(eq(command.jobId, src.id), inArray(command.status, ['queued', 'sent']), scopedDevices)
			)
			.returning({ id: command.id, deviceId: command.deviceId });
		if (cancelled.length === 0) return fail(400, { error: 'nothing' as const });

		await Promise.all(
			cancelled.map((c) => control({ type: 'cancel', commandId: c.id, deviceId: c.deviceId }))
		);
		await audit(event, 'job.cancel', { type: 'job', id: src.id }, { count: cancelled.length });
		return { cancelled: cancelled.length };
	}
};
