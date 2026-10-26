// Power schedules live under /automation now; this module holds the load and form actions so the
// merged page can reuse them (and /schedules can simply redirect).
import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { canManageFor, canSee } from '$lib/server/alerts/access';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { device, deviceGroup, powerScheduleTable, room, school } from '$lib/server/db/schema';
import { authorize, schoolFilter, type Scope } from '$lib/server/rbac';
import { control } from '$lib/server/realtime';
import { effectiveScheduleFor, tierOf } from '$lib/server/schedules/effective';
import { parseScheduleForm, type ScheduleScope } from '$lib/server/schedules/forms';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function visibleGroups(scope: Scope) {
	return db
		.select({
			id: deviceGroup.id,
			name: deviceGroup.name,
			schoolId: deviceGroup.schoolId,
			schoolName: school.name
		})
		.from(deviceGroup)
		.leftJoin(school, eq(school.id, deviceGroup.schoolId))
		.where(
			scope.schoolIds
				? or(isNull(deviceGroup.schoolId), schoolFilter(scope, deviceGroup.schoolId))
				: undefined
		)
		.orderBy(asc(deviceGroup.name));
}

/** The school a schedule row belongs to for permission purposes (group → its school). */
async function owningSchool(row: { schoolId: string | null; groupId: string | null }) {
	if (!row.groupId) return { ok: true as const, schoolId: row.schoolId };
	const [g] = await db
		.select({ schoolId: deviceGroup.schoolId })
		.from(deviceGroup)
		.where(eq(deviceGroup.id, row.groupId));
	return g ? { ok: true as const, schoolId: g.schoolId } : { ok: false as const, schoolId: null };
}

export async function loadSchedules({
	locals,
	cookies,
	url,
	depends
}: {
	locals: App.Locals;
	cookies: RequestEvent['cookies'];
	url: URL;
	depends: (...deps: string[]) => void;
}) {
	depends('app:schedules');
	const scope = authorize(locals, 'view');
	const selected = selectedSchoolId(cookies, scope);

	const [rows, groups, boards] = await Promise.all([
		db.select().from(powerScheduleTable).orderBy(asc(powerScheduleTable.name)),
		visibleGroups(scope),
		db
			.select({
				id: device.id,
				name: device.name,
				schoolName: school.name,
				roomName: room.name
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(
				and(
					isNull(device.revokedAt),
					schoolFilter(scope, device.schoolId),
					selected ? eq(device.schoolId, selected) : undefined
				)
			)
			.orderBy(asc(school.name), asc(device.name))
			.limit(3000)
	]);

	const groupById = new Map(groups.map((g) => [g.id, g]));
	const schoolNames = new Map(
		(await db.select({ id: school.id, name: school.name }).from(school)).map((s) => [s.id, s.name])
	);

	const visible = rows.filter((r) =>
		r.groupId ? groupById.has(r.groupId) : canSee(scope, r.schoolId)
	);

	const schedules = visible.map((r) => {
		const tier = tierOf(r);
		const g = r.groupId ? groupById.get(r.groupId) : undefined;
		const owner = tier === 'group' ? (g?.schoolId ?? null) : r.schoolId;
		// Same target, enabled, newer → this row never wins.
		const newer = r.enabled
			? rows
					.filter(
						(o) =>
							o.id !== r.id &&
							o.enabled &&
							o.groupId === r.groupId &&
							(r.groupId ? true : o.schoolId === r.schoolId) &&
							o.createdAt.getTime() > r.createdAt.getTime()
					)
					.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
			: undefined;
		return {
			id: r.id,
			name: r.name,
			tier,
			schoolId: r.schoolId,
			groupId: r.groupId,
			targetName:
				tier === 'group'
					? (g?.name ?? null)
					: tier === 'school'
						? (schoolNames.get(r.schoolId!) ?? null)
						: null,
			schedule: r.schedule,
			enabled: r.enabled,
			createdAt: r.createdAt,
			manageable: canManageFor(scope, owner),
			shadowedBy: newer?.name ?? null
		};
	});

	const boardParam = url.searchParams.get('board');
	const effective =
		boardParam && UUID.test(boardParam) ? await effectiveScheduleFor(scope, boardParam) : null;

	return {
		schedules,
		groups,
		boards,
		boardId: effective ? boardParam : null,
		effective,
		canManageGlobal: canManageFor(scope, null),
		/** Schools where the user can create school-scoped schedules. */
		manageableSchoolIds: (
			await db.select({ id: school.id }).from(school).where(schoolFilter(scope, school.id))
		)
			.map((s) => s.id)
			.filter((id) => canManageFor(scope, id)),
		today: new Date().toISOString().slice(0, 10)
	};
}

async function checkTarget(scope: Scope, s: ScheduleScope) {
	if (s.kind === 'group') {
		const [g] = await db
			.select({ schoolId: deviceGroup.schoolId })
			.from(deviceGroup)
			.where(eq(deviceGroup.id, s.groupId));
		if (!g) return 'groupId';
		return canManageFor(scope, g.schoolId) ? null : 'groupId';
	}
	if (s.kind === 'school') {
		const [sc] = await db.select({ id: school.id }).from(school).where(eq(school.id, s.schoolId));
		if (!sc) return 'schoolId';
		return canManageFor(scope, s.schoolId) ? null : 'schoolId';
	}
	return canManageFor(scope, null) ? null : 'scope';
}

async function loadManageable(scope: Scope, id: string) {
	const [row] = await db.select().from(powerScheduleTable).where(eq(powerScheduleTable.id, id));
	if (!row) error(404, 'Not found');
	const owner = await owningSchool(row);
	if (!owner.ok || !canSee(scope, owner.schoolId)) error(404, 'Not found');
	if (!canManageFor(scope, owner.schoolId)) error(403, 'Forbidden');
	return row;
}

async function pushConfig() {
	try {
		await control({ type: 'config' });
	} catch (err) {
		console.error('power schedule: config push failed', err);
	}
}

export const scheduleActions = {
	save: async (event: RequestEvent) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const idRaw = String(fd.get('id') ?? '');
		const id = UUID.test(idRaw) ? idRaw : null;
		const parsed = parseScheduleForm(fd);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		const v = parsed.value;
		const bad = await checkTarget(scope, v.scope);
		if (bad) return fail(403, { errors: { [bad]: 'forbidden' } });
		const values = {
			name: v.name,
			enabled: v.enabled,
			schoolId: v.scope.schoolId,
			groupId: v.scope.groupId,
			schedule: v.schedule
		};

		if (id) {
			const before = await loadManageable(scope, id);
			await db.update(powerScheduleTable).set(values).where(eq(powerScheduleTable.id, id));
			await audit(
				event,
				'power_schedule.update',
				{ type: 'power_schedule', id },
				{
					before: {
						name: before.name,
						schoolId: before.schoolId,
						groupId: before.groupId,
						enabled: before.enabled,
						schedule: before.schedule
					},
					after: values
				}
			);
			await pushConfig();
			return { id, created: false };
		}
		const [row] = await db
			.insert(powerScheduleTable)
			.values(values)
			.returning({ id: powerScheduleTable.id });
		await audit(event, 'power_schedule.create', { type: 'power_schedule', id: row.id }, values);
		await pushConfig();
		return { id: row.id, created: true };
	},

	toggle: async (event: RequestEvent) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = String(fd.get('id') ?? '');
		if (!UUID.test(id)) return fail(400, { errors: { id: 'required' } });
		const row = await loadManageable(scope, id);
		const enabled = fd.get('enabled') === 'true';
		await db
			.update(powerScheduleTable)
			.set({ enabled, schedule: { ...row.schedule, enabled } })
			.where(eq(powerScheduleTable.id, id));
		await audit(
			event,
			enabled ? 'power_schedule.enable' : 'power_schedule.disable',
			{ type: 'power_schedule', id },
			{ name: row.name }
		);
		await pushConfig();
		return { id, enabled };
	},

	delete: async (event: RequestEvent) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = String(fd.get('id') ?? '');
		if (!UUID.test(id)) return fail(400, { errors: { id: 'required' } });
		const row = await loadManageable(scope, id);
		await db.delete(powerScheduleTable).where(eq(powerScheduleTable.id, id));
		await audit(
			event,
			'power_schedule.delete',
			{ type: 'power_schedule', id },
			{
				name: row.name,
				schoolId: row.schoolId,
				groupId: row.groupId
			}
		);
		await pushConfig();
		return { id };
	}
};
