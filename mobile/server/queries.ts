// Queries and column expressions used by more than one route file.
import { and, asc, desc, eq, isNull, or, sql as dsql, type SQL } from 'drizzle-orm';
import type { TelemetrySnapshot } from '../../src/lib/server/db/schema/fleet';
import { metricsFromSnapshot } from '../../src/lib/components/devices/metrics';
import { db, schema, type Scope } from './context';
import { schoolWhere } from './http';
import { alertText } from './messages';

export const PAGE_SIZE = 40;

export function pageParam(url: URL): number {
	const n = Number(url.searchParams.get('page') ?? 1);
	return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 100_000) : 1;
}

/** Enrolled (not revoked) boards in the caller's schools. */
export function deviceWhere(scope: Scope): SQL | undefined {
	return and(isNull(schema.device.revokedAt), schoolWhere(scope, schema.device.schoolId));
}

const tel = (key: string) => dsql`(${schema.device.telemetry}->>${dsql.raw(`'${key}'`)})::float8`;
/** Boards report used and total disk space; the percentage is derived, as in the web console. */
export const DISK_PCT = dsql<
	number | null
>`(${tel('diskUsedGb')} / nullif(${tel('diskTotalGb')}, 0) * 100)`;
export const TEMP_C = dsql<number | null>`${tel('tempC')}`;

export const OPEN_ALERTS =
	dsql<number>`(select count(*)::int from ${schema.alert} where ${schema.alert.deviceId} = ${schema.device.id} and ${schema.alert.status} <> 'resolved')`.mapWith(
		Number
	);

/** The stored snapshot plus the percentages the apps draw. */
export function telemetryView(t: TelemetrySnapshot | null) {
	const m = metricsFromSnapshot(t);
	return t && m ? { ...t, memPct: m.memPct, diskPct: m.diskPct } : null;
}

export const schoolOptions = (scope: Scope) =>
	db
		.select({ id: schema.school.id, name: schema.school.name })
		.from(schema.school)
		.where(schoolWhere(scope, schema.school.id))
		.orderBy(asc(schema.school.name));

/** Groups the caller can see: organisation-wide ones plus those of their schools. */
export const groupOptions = (scope: Scope) =>
	db
		.select({
			id: schema.deviceGroup.id,
			name: schema.deviceGroup.name,
			schoolId: schema.deviceGroup.schoolId,
			schoolName: schema.school.name
		})
		.from(schema.deviceGroup)
		.leftJoin(schema.school, eq(schema.school.id, schema.deviceGroup.schoolId))
		.where(
			scope.schoolIds === null
				? undefined
				: or(isNull(schema.deviceGroup.schoolId), schoolWhere(scope, schema.deviceGroup.schoolId))
		)
		.orderBy(asc(schema.deviceGroup.name));

/** Shared scripts plus those of the caller's schools. */
export const visibleScripts = (scope: Scope): SQL | undefined =>
	scope.schoolIds === null
		? undefined
		: or(isNull(schema.script.schoolId), schoolWhere(scope, schema.script.schoolId));

export const scriptOptions = (scope: Scope) =>
	db
		.select({ id: schema.script.id, name: schema.script.name, version: schema.script.version })
		.from(schema.script)
		.where(visibleScripts(scope))
		.orderBy(asc(schema.script.name));

/** Agent releases that can be installed remotely (they have a raw binary). */
export const releaseOptions = () =>
	db
		.select({ version: schema.agentRelease.version, channel: schema.agentRelease.channel })
		.from(schema.agentRelease)
		.innerJoin(
			schema.agentReleaseFile,
			and(
				eq(schema.agentReleaseFile.version, schema.agentRelease.version),
				eq(schema.agentReleaseFile.kind, 'binary')
			)
		)
		.orderBy(desc(schema.agentRelease.uploadedAt));

/** Alert text in the language of the apps. */
export const alertMessage = dsql<string>`${schema.alert.message}`.mapWith(alertText);
