// The dashboard, with the same rules as the web console's `/`.
import { and, asc, count, desc, eq, gte, isNull, ne, or, sql as dsql, type SQL } from 'drizzle-orm';
import { db, schema } from './context';
import { schoolWhere } from './http';
import { alertMessage, deviceWhere, DISK_PCT, OPEN_ALERTS, telemetryView, TEMP_C } from './queries';
import { route, type Ctx, type Route } from './router';

/** Thresholds for the "needs attention" list (percent / °C). */
const DISK_LIMIT = 90;
const TEMP_LIMIT = 80;

const num = (expr: SQL) => dsql<number>`${expr}`.mapWith(Number);
const numOrNull = (v: unknown) => (v == null ? null : Math.round(Number(v) * 10) / 10);
const { alert, alertRule, command, device, deviceMetric, job, room, school } = schema;

async function overview({ scope }: Ctx) {
	const inScope = deviceWhere(scope);
	const isOffline = dsql`${device.status} = 'offline'`;
	const openAlert = ne(alert.status, 'resolved');
	const [
		[fleet],
		[alertCounts],
		[commands],
		attention,
		health,
		alertsBySchool,
		etap,
		agent,
		recentAlerts,
		recentJobs,
		trend
	] = await Promise.all([
		db
			.select({
				total: count(),
				online: num(dsql`count(*) filter (where ${device.status} = 'online')`),
				offline: num(dsql`count(*) filter (where ${isOffline})`),
				offlineLong: num(
					dsql`count(*) filter (where ${isOffline} and (${device.lastSeenAt} is null or ${device.lastSeenAt} < now() - interval '1 hour'))`
				),
				pendingUpdates: num(dsql`count(*) filter (where ${device.upgradableCount} > 0)`),
				pendingPackages: num(dsql`coalesce(sum(${device.upgradableCount}), 0)`)
			})
			.from(device)
			.where(inScope),
		db
			.select({
				open: num(dsql`count(*) filter (where ${alert.status} = 'open')`),
				critical: num(
					dsql`count(*) filter (where ${alert.status} = 'open' and ${alert.severity} = 'critical')`
				),
				warning: num(
					dsql`count(*) filter (where ${alert.status} = 'open' and ${alert.severity} = 'warning')`
				),
				info: num(
					dsql`count(*) filter (where ${alert.status} = 'open' and ${alert.severity} = 'info')`
				),
				acknowledged: num(dsql`count(*) filter (where ${alert.status} = 'acknowledged')`)
			})
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(and(openAlert, inScope)),
		db
			.select({
				failed: num(dsql`count(*) filter (where ${command.status} = 'failed')`),
				expired: num(dsql`count(*) filter (where ${command.status} = 'expired')`)
			})
			.from(command)
			.innerJoin(device, eq(device.id, command.deviceId))
			.where(
				and(
					inScope,
					dsql`coalesce(${command.finishedAt}, ${command.createdAt}) >= now() - interval '24 hours'`
				)
			),
		db
			.select({
				id: device.id,
				schoolId: device.schoolId,
				name: device.name,
				schoolName: school.name,
				roomName: room.name,
				block: room.block,
				floor: room.floor,
				status: device.status,
				lastSeenAt: device.lastSeenAt,
				telemetry: device.telemetry,
				upgradableCount: device.upgradableCount,
				openAlerts: OPEN_ALERTS
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(
				and(
					inScope,
					or(isOffline, dsql`${DISK_PCT} > ${DISK_LIMIT}`, dsql`${TEMP_C} > ${TEMP_LIMIT}`)
				)
			)
			.orderBy(desc(isOffline), dsql`${device.lastSeenAt} asc nulls first`, asc(device.name))
			.limit(12),
		// Schools without boards are listed too, like on the web dashboard.
		db
			.select({
				schoolId: school.id,
				schoolName: school.name,
				total: num(dsql`count(${device.id})`),
				online: num(dsql`count(${device.id}) filter (where ${device.status} = 'online')`)
			})
			.from(school)
			.leftJoin(device, and(eq(device.schoolId, school.id), isNull(device.revokedAt)))
			.where(schoolWhere(scope, school.id))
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
				ruleId: alert.ruleId,
				severity: alert.severity,
				message: alertMessage,
				status: alert.status,
				openedAt: alert.openedAt,
				deviceId: device.id,
				deviceName: device.name,
				schoolName: school.name,
				roomName: room.name,
				ruleName: alertRule.name
			})
			.from(alert)
			.innerJoin(alertRule, eq(alertRule.id, alert.ruleId))
			.innerJoin(device, eq(device.id, alert.deviceId))
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(and(openAlert, inScope))
			.orderBy(desc(alert.openedAt))
			.limit(5),
		// Counted only over the commands that hit boards in scope.
		db
			.select({
				id: job.id,
				name: job.name,
				kind: job.kind,
				createdAt: job.createdAt,
				total: count(),
				succeeded: num(dsql`count(*) filter (where ${command.status} = 'succeeded')`),
				failed: num(dsql`count(*) filter (where ${command.status} in ('failed', 'expired'))`),
				pending: num(dsql`count(*) filter (where ${command.status} in ('queued', 'sent', 'acked'))`)
			})
			.from(job)
			.innerJoin(command, eq(command.jobId, job.id))
			.innerJoin(device, eq(device.id, command.deviceId))
			.where(inScope)
			.groupBy(job.id, job.name, job.kind, job.createdAt)
			.orderBy(desc(job.createdAt))
			.limit(5),
		// Fleet averages over the last 6 h in 15-minute buckets.
		db
			.select({
				t: num(
					dsql`extract(epoch from date_bin('15 minutes', ${deviceMetric.ts}, timestamptz '2000-01-01')) * 1000`
				),
				cpuPct: dsql<number | null>`avg(${deviceMetric.cpuPct})`.mapWith(numOrNull),
				tempC: dsql<number | null>`avg(${deviceMetric.tempC})`.mapWith(numOrNull)
			})
			.from(deviceMetric)
			.innerJoin(device, eq(device.id, deviceMetric.deviceId))
			.where(and(inScope, gte(deviceMetric.ts, dsql`now() - interval '6 hours'`)))
			.groupBy(dsql`1`)
			.orderBy(dsql`1`)
	]);

	const alertsOf = new Map(alertsBySchool.map((a) => [a.schoolId, a.n]));
	return {
		counts: {
			devices: fleet.total,
			online: fleet.online,
			offline: fleet.offline,
			offlineLong: fleet.offlineLong,
			/** Boards with updates waiting; `pendingPackages` is the number of packages. */
			pendingUpdates: fleet.pendingUpdates,
			pendingPackages: fleet.pendingPackages,
			openAlerts: alertCounts.open + alertCounts.acknowledged,
			failedCommands: commands.failed,
			expiredCommands: commands.expired
		},
		alertCounts,
		attention: attention.map((d) => ({ ...d, telemetry: telemetryView(d.telemetry) })),
		health: health.map((h) => ({ ...h, alerts: alertsOf.get(h.schoolId) ?? 0 })),
		versions: { etap, agent },
		recentAlerts,
		recentJobs,
		trend: trend.map(({ t, ...row }) => ({ ts: new Date(t).toISOString(), ...row }))
	};
}

export const overviewRoutes: Route[] = [route('GET', '/api/v1/overview', 'view', overview)];
