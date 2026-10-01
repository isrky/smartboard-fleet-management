import { and, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { commandKinds, type CommandKind } from '$lib/protocol';
import { isBucket, isJobStatus, statusesOf, type JobStatus } from '$lib/components/jobs/status';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import {
	command,
	device,
	deviceGroup,
	job,
	room,
	school,
	user,
	type JobTarget
} from '$lib/server/db/schema';
import { authorize, schoolFilter, type Scope } from '$lib/server/rbac';
import type { PageServerLoad } from './$types';

const PAGE_SIZE = 25;

const int = (expr: SQL) => sql<number>`(${expr})::int`;
const countWhere = (cond: SQL) => int(sql`count(*) filter (where ${cond})`);

export const load: PageServerLoad = async ({ locals, cookies, url }) => {
	const scope = authorize(locals, 'view');
	const schoolId = selectedSchoolId(cookies, scope);

	const tab = url.searchParams.get('tab') === 'commands' ? 'commands' : 'jobs';
	const kindParam = url.searchParams.get('kind');
	const kind = commandKinds.includes(kindParam as CommandKind) ? (kindParam as CommandKind) : null;
	const statusParam = url.searchParams.get('status');
	const mine = url.searchParams.get('mine') === '1';
	const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
	const offset = (page - 1) * PAGE_SIZE;

	// A command is visible when its board is in one of the user's schools (and in the
	// school picked in the top-bar switcher, if any).
	const deviceScope = and(
		schoolFilter(scope, device.schoolId),
		schoolId ? eq(device.schoolId, schoolId) : undefined
	);

	// Per-job progress, aggregated in the database over the visible commands only.
	const agg = db
		.select({
			jobId: sql<string>`${command.jobId}`.as('job_id'),
			total: int(sql`count(*)`).as('total'),
			succeeded: countWhere(sql`${command.status} = 'succeeded'`).as('succeeded'),
			failed: countWhere(sql`${command.status} = 'failed'`).as('failed'),
			expired: countWhere(sql`${command.status} = 'expired'`).as('expired'),
			cancelled: countWhere(sql`${command.status} = 'cancelled'`).as('cancelled'),
			running: countWhere(sql`${command.status} in ('sent', 'acked')`).as('running'),
			pending: countWhere(sql`${command.status} = 'queued'`).as('pending')
		})
		.from(command)
		.innerJoin(device, eq(device.id, command.deviceId))
		.where(and(isNotNull(command.jobId), deviceScope))
		.groupBy(command.jobId)
		.as('agg');

	const statusCond: Record<JobStatus, SQL> = {
		running: sql`${agg.running} + ${agg.pending} > 0`,
		cancelled: sql`${agg.running} + ${agg.pending} = 0 and ${agg.cancelled} = ${agg.total}`,
		failures: sql`${agg.running} + ${agg.pending} = 0 and ${agg.failed} + ${agg.expired} > 0`,
		completed: sql`${agg.running} + ${agg.pending} = 0 and ${agg.failed} + ${agg.expired} = 0 and ${agg.cancelled} < ${agg.total}`
	};

	// Status strip: jobs per derived state + single commands still waiting, in one pass each.
	const [strip] = await db
		.select({
			running: countWhere(statusCond.running),
			failures: countWhere(statusCond.failures),
			completed: countWhere(statusCond.completed),
			waiting: int(sql`coalesce(sum(${agg.pending}), 0)`)
		})
		.from(agg);

	const kinds = commandKinds;

	if (tab === 'commands') {
		const bucket = isBucket(statusParam) ? statusParam : null;
		const rows = await db
			.select({
				id: command.id,
				kind: command.kind,
				status: command.status,
				progress: command.progress,
				createdAt: command.createdAt,
				sentAt: command.sentAt,
				finishedAt: command.finishedAt,
				error: sql<string | null>`${command.result}->>'error'`,
				deviceId: command.deviceId,
				deviceName: device.name,
				roomName: room.name,
				schoolName: school.name,
				creatorName: user.name,
				fullCount: int(sql`count(*) over ()`)
			})
			.from(command)
			.innerJoin(device, eq(device.id, command.deviceId))
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.leftJoin(user, eq(user.id, command.createdBy))
			.where(
				and(
					isNull(command.jobId),
					deviceScope,
					kind ? eq(command.kind, kind) : undefined,
					bucket
						? inArray(
								command.status,
								statusesOf(bucket) as (typeof command.status.enumValues)[number][]
							)
						: undefined,
					mine ? eq(command.createdBy, scope.userId) : undefined
				)
			)
			.orderBy(desc(command.createdAt))
			.limit(PAGE_SIZE)
			.offset(offset);

		return {
			tab,
			filters: { kind, status: bucket, mine },
			kinds,
			strip,
			page,
			pageSize: PAGE_SIZE,
			total: rows[0]?.fullCount ?? 0,
			jobs: [],
			commands: rows
		};
	}

	const status = isJobStatus(statusParam) ? statusParam : null;
	const rows = await db
		.select({
			id: job.id,
			name: job.name,
			kind: job.kind,
			target: job.target,
			createdAt: job.createdAt,
			creatorName: user.name,
			creatorEmail: user.email,
			total: agg.total,
			succeeded: agg.succeeded,
			failed: agg.failed,
			expired: agg.expired,
			cancelled: agg.cancelled,
			running: agg.running,
			pending: agg.pending,
			fullCount: int(sql`count(*) over ()`)
		})
		.from(job)
		.innerJoin(agg, eq(agg.jobId, job.id))
		.leftJoin(user, eq(user.id, job.createdBy))
		.where(
			and(
				kind ? eq(job.kind, kind) : undefined,
				mine ? eq(job.createdBy, scope.userId) : undefined,
				status ? statusCond[status] : undefined
			)
		)
		.orderBy(desc(job.createdAt))
		.limit(PAGE_SIZE)
		.offset(offset);

	const names = await targetNames(
		scope,
		rows.map((r) => r.target)
	);

	return {
		tab,
		filters: { kind, status, mine },
		kinds,
		strip,
		page,
		pageSize: PAGE_SIZE,
		total: rows[0]?.fullCount ?? 0,
		jobs: rows.map(({ target, ...r }) => ({
			...r,
			targets: summarize(target, names)
		})),
		commands: []
	};
};

type Names = Map<string, string>;

/** Resolve the ids referenced by a page of job targets to names (one query per kind, ≤ 25 jobs).
 * Names outside the viewer's schools are dropped so a multi-school job leaks nothing. */
async function targetNames(scope: Scope, targets: JobTarget[]): Promise<Names> {
	const ids = {
		school: new Set<string>(),
		room: new Set<string>(),
		group: new Set<string>(),
		device: new Set<string>()
	};
	for (const t of targets) {
		t.schoolIds?.forEach((id) => ids.school.add(id));
		t.roomIds?.forEach((id) => ids.room.add(id));
		t.groupIds?.forEach((id) => ids.group.add(id));
		// Only name boards for small selections; larger ones are shown as a count.
		if ((t.deviceIds?.length ?? 0) <= 3) t.deviceIds?.forEach((id) => ids.device.add(id));
	}
	const none = Promise.resolve([] as { id: string; name: string }[]);
	// Org-wide groups (schoolId null) stay visible to scoped users; everything else is scoped.
	const groupScope = scope.schoolIds
		? or(isNull(deviceGroup.schoolId), schoolFilter(scope, deviceGroup.schoolId))
		: undefined;
	const all = await Promise.all([
		ids.school.size
			? db
					.select({ id: school.id, name: school.name })
					.from(school)
					.where(and(inArray(school.id, [...ids.school]), schoolFilter(scope, school.id)))
			: none,
		ids.room.size
			? db
					.select({ id: room.id, name: room.name })
					.from(room)
					.where(and(inArray(room.id, [...ids.room]), schoolFilter(scope, room.schoolId)))
			: none,
		ids.group.size
			? db
					.select({ id: deviceGroup.id, name: deviceGroup.name })
					.from(deviceGroup)
					.where(and(inArray(deviceGroup.id, [...ids.group]), groupScope))
			: none,
		ids.device.size
			? db
					.select({ id: device.id, name: device.name })
					.from(device)
					.where(and(inArray(device.id, [...ids.device]), schoolFilter(scope, device.schoolId)))
			: none
	]);
	return new Map(all.flat().map((r) => [r.id, r.name]));
}

export type TargetPart = {
	kind: 'school' | 'room' | 'group' | 'device';
	count: number;
	names: string[];
};

function summarize(target: JobTarget, names: Names): TargetPart[] {
	const part = (kind: TargetPart['kind'], list: string[] | undefined): TargetPart | null =>
		list?.length
			? {
					kind,
					count: list.length,
					names: list
						.slice(0, 3)
						.map((id) => names.get(id))
						.filter((n): n is string => !!n)
				}
			: null;
	return [
		part('school', target.schoolIds),
		part('room', target.roomIds),
		part('group', target.groupIds),
		part('device', target.deviceIds)
	].filter((p): p is TargetPart => p !== null);
}
