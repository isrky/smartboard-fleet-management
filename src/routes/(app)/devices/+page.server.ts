import { and, asc, count, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { PAGE_SIZE, parseFilters } from '$lib/components/devices/filters';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { alert, device, deviceGroup, room, school } from '$lib/server/db/schema';
import { effectiveSchool, classRankFor, fleetOrder, fleetWhere } from '$lib/server/devices/fleet';
import { authorize, schoolFilter } from '$lib/server/rbac';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, cookies, url, depends }) => {
	depends('app:devices');
	const scope = authorize(locals, 'view');
	const filters = parseFilters(url.searchParams);
	const schoolId = effectiveSchool(filters, scope, selectedSchoolId(cookies, scope));
	const where = fleetWhere(filters, scope, schoolId);

	// Status strip counts ignore the narrowing filters: they describe the school (or estate).
	const stripWhere = and(
		schoolFilter(scope, device.schoolId),
		schoolId ? eq(device.schoolId, schoolId) : undefined
	);
	const tel = (k: string) => sql`(${device.telemetry}->>${k})::float8`;
	const active = sql`${device.revokedAt} is null`;
	// Room names in the wild mix separators and case ("10-B", "10B", "11-a"), so the filter
	// groups by class first and then compares a separator/case-insensitive label.
	const roomLabel = sql`lower(regexp_replace(${room.name}, '[^0-9A-Za-z]', '', 'g'))`;

	const openAlerts = db
		.select({ deviceId: alert.deviceId, n: count().as('n') })
		.from(alert)
		.where(ne(alert.status, 'resolved'))
		.groupBy(alert.deviceId)
		.as('open_alerts');

	const [[{ total }], rows, [strip], rooms, groups, etapVersions, agentVersions] =
		await Promise.all([
			db.select({ total: count() }).from(device).where(where),
			db
				.select({
					id: device.id,
					name: device.name,
					hostname: device.hostname,
					status: device.status,
					lastSeenAt: device.lastSeenAt,
					etapVersion: device.etapVersion,
					agentVersion: device.agentVersion,
					upgradableCount: device.upgradableCount,
					telemetry: device.telemetry,
					revokedAt: device.revokedAt,
					schoolId: device.schoolId,
					schoolName: school.name,
					roomName: room.name,
					roomBlock: room.block,
					roomFloor: room.floor,
					openAlerts: sql<number>`coalesce(${openAlerts.n}, 0)::int`
				})
				.from(device)
				.innerJoin(school, eq(school.id, device.schoolId))
				.leftJoin(room, eq(room.id, device.roomId))
				.leftJoin(openAlerts, eq(openAlerts.deviceId, device.id))
				.where(where)
				.orderBy(...fleetOrder(filters))
				.limit(PAGE_SIZE)
				.offset((filters.page - 1) * PAGE_SIZE),
			db
				.select({
					total: sql<number>`count(*) filter (where ${active})::int`,
					online: sql<number>`count(*) filter (where ${active} and ${device.status} = 'online')::int`,
					offline: sql<number>`count(*) filter (where ${active} and ${device.status} = 'offline')::int`,
					inUse: sql<number>`count(*) filter (where ${active} and ${device.status} = 'online' and ${device.telemetry}->>'activeUser' is not null)::int`,
					updates: sql<number>`count(*) filter (where ${active} and ${device.upgradableCount} > 0)::int`,
					diskHigh: sql<number>`count(*) filter (where ${active} and ${tel('diskUsedGb')} / nullif(${tel('diskTotalGb')}, 0) > 0.9)::int`,
					revoked: sql<number>`count(*) filter (where not ${active})::int`
				})
				.from(device)
				.where(stripWhere),
			db
				.select({ id: room.id, name: room.name, block: room.block, schoolName: school.name })
				.from(room)
				.innerJoin(school, eq(school.id, room.schoolId))
				.where(
					and(
						schoolFilter(scope, room.schoolId),
						schoolId ? eq(room.schoolId, schoolId) : undefined
					)
				)
				.orderBy(asc(school.name), asc(room.block), asc(classRankFor(room.name)), asc(roomLabel)),
			db
				.select({ id: deviceGroup.id, name: deviceGroup.name })
				.from(deviceGroup)
				.where(
					or(
						isNull(deviceGroup.schoolId),
						and(
							schoolFilter(scope, deviceGroup.schoolId),
							schoolId ? eq(deviceGroup.schoolId, schoolId) : undefined
						)
					)
				)
				.orderBy(asc(deviceGroup.name)),
			db
				.selectDistinct({ v: device.etapVersion })
				.from(device)
				.where(and(stripWhere, isNotNull(device.etapVersion)))
				.orderBy(asc(device.etapVersion)),
			db
				.selectDistinct({ v: device.agentVersion })
				.from(device)
				.where(and(stripWhere, isNotNull(device.agentVersion)))
				.orderBy(asc(device.agentVersion))
		]);

	return {
		filters,
		schoolId,
		total,
		devices: rows,
		strip,
		options: {
			rooms,
			groups,
			etapVersions: etapVersions.map((r) => r.v as string),
			agentVersions: agentVersions.map((r) => r.v as string)
		}
	};
};
