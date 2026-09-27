import { and, asc, count, desc, eq, gte, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { alert, command, device, deviceMetric, job, room, school } from '$lib/server/db/schema';
import { authorize, schoolFilter } from '$lib/server/rbac';
import type {
	AttentionRow,
	FleetCounts,
	MetricPoint,
	RecentAlert,
	RecentJob,
	SchoolHealthRow,
	VersionCount
} from '$lib/components/dashboard/types';
import type { PageServerLoad } from './$types';

/** Thresholds for the "needs attention" list (percent / °C). */
const DISK_LIMIT = 90;
const TEMP_LIMIT = 80;
const ATTENTION_LIMIT = 12;

const num = (v: unknown) => Number(v ?? 0);
const numOrNull = (v: unknown) => (v == null ? null : Number(v));
const n = (expr: SQL) => sql<number>`${expr}`.mapWith(num);

export const load: PageServerLoad = async ({ locals, cookies, depends }) => {
	depends('app:dashboard');
	const scope = authorize(locals, 'view');
	const selected = selectedSchoolId(cookies, scope);

	// Every device-based query is limited to enrolled (not revoked) boards in the
	// user's schools and, when the top-bar switcher is set, that one school.
	const inScope = and(
		isNull(device.revokedAt),
		schoolFilter(scope, device.schoolId),
		selected ? eq(device.schoolId, selected) : undefined
	);

	const diskPct = sql<
		number | null
	>`((${device.telemetry}->>'diskUsedGb')::float8 / nullif((${device.telemetry}->>'diskTotalGb')::float8, 0) * 100)`;
	const tempC = sql<number | null>`(${device.telemetry}->>'tempC')::float8`;
	const isOffline = sql`${device.status} = 'offline'`;
	const needsAttention = sql`(${isOffline} or ${diskPct} > ${DISK_LIMIT} or ${tempC} > ${TEMP_LIMIT})`;
	const openAlert = ne(alert.status, 'resolved');
	const since24h = sql`now() - interval '24 hours'`;

	const [
		[fleet],
		alertsBySeverity,
		[commands],
		attention,
		[attentionTotal],
		schools,
		alertsBySchool,
		etap,
		agent,
		recentAlerts,
		recentJobs,
		metrics
	] = await Promise.all([
		db
			.select({
				total: count(),
				online: n(sql`count(*) filter (where ${device.status} = 'online')`),
				offline: n(sql`count(*) filter (where ${isOffline})`),
				offlineLong: n(
					sql`count(*) filter (where ${isOffline} and (${device.lastSeenAt} is null or ${device.lastSeenAt} < now() - interval '1 hour'))`
				),
				pendingUpdates: n(sql`count(*) filter (where ${device.upgradableCount} > 0)`),
				pendingPackages: n(sql`coalesce(sum(${device.upgradableCount}), 0)`)
			})
			.from(device)
			.where(inScope),

		db
			.select({ severity: alert.severity, n: count() })
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(and(openAlert, inScope))
			.groupBy(alert.severity),

		db
			.select({
				failed: n(sql`count(*) filter (where ${command.status} = 'failed')`),
				expired: n(sql`count(*) filter (where ${command.status} = 'expired')`)
			})
			.from(command)
			.innerJoin(device, eq(device.id, command.deviceId))
			.where(
				and(inScope, sql`coalesce(${command.finishedAt}, ${command.createdAt}) >= ${since24h}`)
			),

		db
			.select({
				id: device.id,
				name: device.name,
				status: device.status,
				lastSeenAt: device.lastSeenAt,
				roomName: room.name,
				block: room.block,
				floor: room.floor,
				schoolName: school.name,
				diskPct: diskPct.mapWith(numOrNull),
				tempC: tempC.mapWith(numOrNull)
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(and(inScope, needsAttention))
			.orderBy(
				desc(isOffline),
				sql`${device.lastSeenAt} asc nulls first`,
				sql`greatest(coalesce(${tempC} - ${TEMP_LIMIT}, 0), coalesce(${diskPct} - ${DISK_LIMIT}, 0)) desc`,
				asc(device.name)
			)
			.limit(ATTENTION_LIMIT),

		db.select({ n: count() }).from(device).where(and(inScope, needsAttention)),

		db
			.select({
				id: school.id,
				name: school.name,
				total: n(sql`count(${device.id})`),
				online: n(sql`count(${device.id}) filter (where ${device.status} = 'online')`),
				pendingUpdates: n(sql`count(${device.id}) filter (where ${device.upgradableCount} > 0)`)
			})
			.from(school)
			.leftJoin(device, and(eq(device.schoolId, school.id), isNull(device.revokedAt)))
			.where(and(schoolFilter(scope, school.id), selected ? eq(school.id, selected) : undefined))
			.groupBy(school.id, school.name)
			.orderBy(asc(school.name)),

		db
			.select({ schoolId: device.schoolId, n: count() })
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(and(openAlert, inScope))
			.groupBy(device.schoolId),

		db
			.select({ version: device.etapVersion, count: count() })
			.from(device)
			.where(inScope)
			.groupBy(device.etapVersion)
			.orderBy(desc(count()), desc(device.etapVersion)),

		db
			.select({ version: device.agentVersion, count: count() })
			.from(device)
			.where(inScope)
			.groupBy(device.agentVersion)
			.orderBy(desc(count()), desc(device.agentVersion)),

		db
			.select({
				id: alert.id,
				deviceId: alert.deviceId,
				severity: alert.severity,
				status: alert.status,
				message: alert.message,
				openedAt: alert.openedAt,
				deviceName: device.name,
				roomName: room.name,
				schoolName: school.name
			})
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(and(openAlert, inScope))
			.orderBy(desc(alert.openedAt))
			.limit(5),

		// Bulk jobs, counted only over the commands that hit boards in scope.
		db
			.select({
				id: job.id,
				name: job.name,
				kind: job.kind,
				createdAt: job.createdAt,
				total: count(),
				succeeded: n(sql`count(*) filter (where ${command.status} = 'succeeded')`),
				failed: n(sql`count(*) filter (where ${command.status} in ('failed', 'expired'))`),
				pending: n(sql`count(*) filter (where ${command.status} in ('queued', 'sent', 'acked'))`)
			})
			.from(job)
			.innerJoin(command, eq(command.jobId, job.id))
			.innerJoin(device, eq(device.id, command.deviceId))
			.where(inScope)
			.groupBy(job.id, job.name, job.kind, job.createdAt)
			.orderBy(desc(job.createdAt))
			.limit(5),

		// Fleet averages over the last 6 h in 15-minute buckets. date_bin works with
		// or without TimescaleDB (time_bucket would be equivalent there).
		db
			.select({
				t: n(
					sql`extract(epoch from date_bin('15 minutes', ${deviceMetric.ts}, timestamptz '2000-01-01')) * 1000`
				),
				cpu: sql<number | null>`avg(${deviceMetric.cpuPct})`.mapWith(numOrNull),
				temp: sql<number | null>`avg(${deviceMetric.tempC})`.mapWith(numOrNull)
			})
			.from(deviceMetric)
			.innerJoin(device, eq(device.id, deviceMetric.deviceId))
			.where(and(inScope, gte(deviceMetric.ts, sql`now() - interval '6 hours'`)))
			.groupBy(sql`1`)
			.orderBy(sql`1`)
	]);

	const severity = (s: string) => alertsBySeverity.find((a) => a.severity === s)?.n ?? 0;
	const counts: FleetCounts = {
		total: fleet?.total ?? 0,
		online: fleet?.online ?? 0,
		offline: fleet?.offline ?? 0,
		offlineLong: fleet?.offlineLong ?? 0,
		pendingUpdates: fleet?.pendingUpdates ?? 0,
		pendingPackages: fleet?.pendingPackages ?? 0,
		alerts: {
			critical: severity('critical'),
			warning: severity('warning'),
			info: severity('info')
		},
		commandsFailed24h: commands?.failed ?? 0,
		commandsExpired24h: commands?.expired ?? 0
	};

	const alertMap = new Map(alertsBySchool.map((a) => [a.schoolId, a.n]));
	const schoolHealth: SchoolHealthRow[] = schools.map((s) => ({
		...s,
		openAlerts: alertMap.get(s.id) ?? 0
	}));

	return {
		counts,
		attention: attention satisfies AttentionRow[],
		attentionTotal: attentionTotal?.n ?? 0,
		limits: { disk: DISK_LIMIT, temp: TEMP_LIMIT },
		schoolHealth,
		etapVersions: etap satisfies VersionCount[],
		agentVersions: agent satisfies VersionCount[],
		recentAlerts: recentAlerts satisfies RecentAlert[],
		recentJobs: recentJobs satisfies RecentJob[],
		metrics: metrics satisfies MetricPoint[],
		generatedAt: new Date()
	};
};
