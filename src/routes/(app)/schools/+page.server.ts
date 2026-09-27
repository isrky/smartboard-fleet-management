import { and, asc, count, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { alert, device, room, school } from '$lib/server/db/schema';
import { authorize, schoolFilter } from '$lib/server/rbac';
import { createSchool, deleteSchool, formId, updateSchool } from './schools.server';
import type { Actions, PageServerLoad } from './$types';

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	depends('app:schools');
	const scope = authorize(locals, 'view');
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const pattern = `%${escapeLike(q)}%`;

	const rows = await db
		.select()
		.from(school)
		.where(
			and(
				schoolFilter(scope, school.id),
				q
					? or(
							ilike(school.name, pattern),
							ilike(school.code, pattern),
							ilike(school.city, pattern),
							ilike(school.district, pattern)
						)
					: undefined
			)
		)
		.orderBy(asc(school.name));

	const ids = rows.map((r) => r.id);
	const [boardStats, alertStats, roomStats, [totals]] = await Promise.all([
		ids.length
			? db
					.select({
						schoolId: device.schoolId,
						all: count(),
						total: sql<number>`count(*) filter (where ${device.revokedAt} is null)`.mapWith(Number),
						online:
							sql<number>`count(*) filter (where ${device.revokedAt} is null and ${device.status} = 'online')`.mapWith(
								Number
							),
						updates:
							sql<number>`count(*) filter (where ${device.revokedAt} is null and ${device.upgradableCount} > 0)`.mapWith(
								Number
							)
					})
					.from(device)
					.where(inArray(device.schoolId, ids))
					.groupBy(device.schoolId)
			: [],
		ids.length
			? db
					.select({ schoolId: device.schoolId, n: count() })
					.from(alert)
					.innerJoin(device, eq(device.id, alert.deviceId))
					.where(and(ne(alert.status, 'resolved'), inArray(device.schoolId, ids)))
					.groupBy(device.schoolId)
			: [],
		ids.length
			? db
					.select({ schoolId: room.schoolId, n: count() })
					.from(room)
					.where(inArray(room.schoolId, ids))
					.groupBy(room.schoolId)
			: [],
		// Unfiltered count so the empty-search state can tell "no match" from "no schools".
		db.select({ n: count() }).from(school).where(schoolFilter(scope, school.id))
	]);

	const boards = new Map(boardStats.map((b) => [b.schoolId, b]));
	const alerts = new Map(alertStats.map((a) => [a.schoolId, a.n]));
	const rooms = new Map(roomStats.map((r) => [r.schoolId, r.n]));

	return {
		q,
		totalSchools: totals?.n ?? 0,
		schools: rows.map((s) => ({
			id: s.id,
			name: s.name,
			code: s.code,
			city: s.city,
			district: s.district,
			address: s.address,
			contactName: s.contactName,
			contactPhone: s.contactPhone,
			rooms: rooms.get(s.id) ?? 0,
			boards: boards.get(s.id)?.total ?? 0,
			online: boards.get(s.id)?.online ?? 0,
			updates: boards.get(s.id)?.updates ?? 0,
			/** every device row, including revoked ones — blocks deletion */
			deviceRows: boards.get(s.id)?.all ?? 0,
			alerts: alerts.get(s.id) ?? 0
		}))
	};
};

export const actions: Actions = {
	create: async (event) => createSchool(event, await event.request.formData()),
	update: async (event) => {
		const form = await event.request.formData();
		return updateSchool(event, formId(form, 'id'), form);
	},
	delete: async (event) => {
		const form = await event.request.formData();
		return deleteSchool(event, formId(form, 'id'));
	}
};
