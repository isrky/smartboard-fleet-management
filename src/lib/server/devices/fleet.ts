// Server-side fleet queries shared by /devices, /devices/[id] and /api/devices/*.
import { error } from '@sveltejs/kit';
import {
	and,
	asc,
	eq,
	gt,
	ilike,
	inArray,
	isNotNull,
	isNull,
	or,
	sql,
	type AnyColumn,
	type SQL
} from 'drizzle-orm';
import type { DeviceFilters, SortKey } from '$lib/components/devices/filters';
import { db } from '$lib/server/db';
import { device, deviceGroupMember, room } from '$lib/server/db/schema';
import { can, schoolFilter, type Scope } from '$lib/server/rbac';

/** The school the list is narrowed to: explicit filter, else the top-bar school, if in scope. */
export function effectiveSchool(
	f: DeviceFilters,
	scope: Scope,
	selected: string | null
): string | null {
	const school = f.school === undefined ? selected : f.school;
	if (!school) return null;
	return can(scope, 'view', school) ? school : null;
}

/** Strict UUID: a loose pattern lets a non-uuid reach the uuid column and error in Postgres. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeLike(s: string) {
	return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** WHERE clause for the fleet list; always RBAC-scoped. */
export function fleetWhere(f: DeviceFilters, scope: Scope, school: string | null): SQL | undefined {
	const clauses: (SQL | undefined)[] = [schoolFilter(scope, device.schoolId)];
	if (school) clauses.push(eq(device.schoolId, school));
	if (f.q) {
		const like = `%${escapeLike(f.q)}%`;
		clauses.push(
			or(
				ilike(device.name, like),
				ilike(device.hostname, like),
				ilike(device.serial, like),
				ilike(device.lastIp, like)
			)
		);
	}
	if (f.room) clauses.push(eq(device.roomId, f.room));
	if (f.group) {
		clauses.push(
			inArray(
				device.id,
				db
					.select({ id: deviceGroupMember.deviceId })
					.from(deviceGroupMember)
					.where(eq(deviceGroupMember.groupId, f.group))
			)
		);
	}
	if (f.status === 'revoked') clauses.push(isNotNull(device.revokedAt));
	else {
		clauses.push(isNull(device.revokedAt));
		if (f.status) clauses.push(eq(device.status, f.status));
	}
	if (f.etap) clauses.push(eq(device.etapVersion, f.etap));
	if (f.agent) clauses.push(eq(device.agentVersion, f.agent));
	if (f.updates) clauses.push(gt(device.upgradableCount, 0));
	return and(...clauses);
}

const tel = (key: string) => sql`(${device.telemetry}->>${key})::float8`;

/**
 * The visible board name is the natural label ("10-B"); the class number comes from the board
 * name when it starts with one, otherwise from the room (a board named "etap" in room 10-A still
 * belongs to class 10). This ignores room names that carry a block prefix ("A Blok 10-A").
 */
const classLabel = device.name;
const classSource = sql`case
	when ${device.name} ~ '^[0-9]' then ${device.name}
	else coalesce(${room.name}, ${device.name})
end`;

/** 9..12 in numeric order, everything else after them (labs, offices, unplaced boards). */
export function classRankFor(column: AnyColumn | SQL): SQL {
	const n = sql<number>`coalesce((regexp_match(${column}, '^([0-9]{1,3})'))[1]::int, 0)`;
	return sql<number>`case when ${n} between 9 and 12 then ${n} else 100 end`;
}

const classRank = classRankFor(classSource);
const statusRank = sql<number>`case
	when ${device.revokedAt} is not null then 2
	when ${device.status} = 'online' then 0
	else 1
end`;

const sortExpr: Record<Exclude<SortKey, 'name' | 'status'>, SQL | AnyColumn> = {
	etap: device.etapVersion,
	cpu: tel('cpuPct'),
	mem: sql`${tel('memUsedMb')} / nullif(${tel('memTotalMb')}, 0)`,
	disk: sql`${tel('diskUsedGb')} / nullif(${tel('diskTotalGb')}, 0)`,
	temp: tel('tempC'),
	updates: device.upgradableCount,
	lastSeen: device.lastSeenAt
};

export function fleetOrder(f: DeviceFilters): SQL[] {
	// Natural order: 9, 10, 11, 12, then the remaining rooms/labels. This is the secondary
	// order for every sort key, and the primary order when the user sorts by board name.
	const natural = [
		sql`${classRank} asc`,
		sql`${classLabel} asc`,
		sql`${device.name} asc`,
		sql`${device.id} asc`
	];
	if (f.sort === 'name') return natural;
	const expr = f.sort === 'status' ? statusRank : sortExpr[f.sort];
	const primary = f.dir === 'asc' ? sql`${expr} asc nulls last` : sql`${expr} desc nulls last`;
	return [primary, ...natural];
}

/** Every matching id (for "all N matching filters" bulk actions). Capped for safety. */
export async function fleetIds(
	f: DeviceFilters,
	scope: Scope,
	school: string | null,
	limit = 10_000
) {
	const rows = await db
		.select({ id: device.id })
		.from(device)
		.where(fleetWhere(f, scope, school))
		.orderBy(asc(device.name))
		.limit(limit);
	return rows.map((r) => r.id);
}

/** Load one device for a detail route; 404 when missing or outside the user's schools. */
export async function loadScopedDevice(scope: Scope, id: string) {
	if (!UUID.test(id)) error(404, 'Not found');
	const [row] = await db
		.select()
		.from(device)
		.where(and(eq(device.id, id), schoolFilter(scope, device.schoolId)));
	if (!row) error(404, 'Not found');
	return row;
}
