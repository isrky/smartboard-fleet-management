import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { and, asc, count, eq, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import {
	asGroupColor,
	groupColors,
	type BoardRow,
	type GroupRow
} from '$lib/components/schools/model';
import { audit } from '$lib/server/audit';
import { db } from '$lib/server/db';
import { alert, device, deviceGroup, deviceGroupMember, room, school } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { control } from '$lib/server/realtime';
import { formId, formIds, parseForm, updateSchool, uuid } from '../schools.server';
import type { Actions, PageServerLoad } from './$types';

function schoolId(params: { id: string }) {
	const parsed = uuid.safeParse(params.id);
	if (!parsed.success) error(404, 'Not found');
	return parsed.data;
}

export const load: PageServerLoad = async ({ locals, params, depends }) => {
	depends('app:school');
	const id = schoolId(params);
	authorize(locals, 'view', id);

	const [row] = await db.select().from(school).where(eq(school.id, id));
	if (!row) error(404, 'Not found');

	const [rooms, devices, alertCounts, groups, members] = await Promise.all([
		db
			.select({ id: room.id, name: room.name, block: room.block, floor: room.floor })
			.from(room)
			.where(eq(room.schoolId, id))
			.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
		db
			.select({
				id: device.id,
				name: device.name,
				hostname: device.hostname,
				roomId: device.roomId,
				status: device.status,
				telemetry: device.telemetry,
				upgradableCount: device.upgradableCount
			})
			.from(device)
			.where(and(eq(device.schoolId, id), isNull(device.revokedAt)))
			.orderBy(asc(device.name)),
		db
			.select({ deviceId: alert.deviceId, n: count() })
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(and(eq(device.schoolId, id), ne(alert.status, 'resolved')))
			.groupBy(alert.deviceId),
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name, color: deviceGroup.color })
			.from(deviceGroup)
			.where(eq(deviceGroup.schoolId, id))
			.orderBy(asc(deviceGroup.name)),
		db
			.select({ groupId: deviceGroupMember.groupId, deviceId: deviceGroupMember.deviceId })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.innerJoin(device, eq(device.id, deviceGroupMember.deviceId))
			.where(and(eq(deviceGroup.schoolId, id), isNull(device.revokedAt)))
	]);

	const alertsBy = new Map(alertCounts.map((a) => [a.deviceId, a.n]));
	const boards: BoardRow[] = devices.map((d) => ({
		id: d.id,
		name: d.name,
		hostname: d.hostname,
		roomId: d.roomId,
		status: d.status,
		screenOn: d.telemetry?.screenOn ?? null,
		activeUser: d.telemetry?.activeUser ?? null,
		upgradableCount: d.upgradableCount,
		alerts: alertsBy.get(d.id) ?? 0
	}));

	const groupRows: GroupRow[] = groups.map((g) => ({
		id: g.id,
		name: g.name,
		color: asGroupColor(g.color),
		deviceIds: members.filter((mb) => mb.groupId === g.id).map((mb) => mb.deviceId)
	}));

	return {
		school: {
			id: row.id,
			name: row.name,
			code: row.code,
			city: row.city,
			district: row.district,
			address: row.address,
			contactName: row.contactName,
			contactPhone: row.contactPhone,
			createdAt: row.createdAt
		},
		rooms,
		boards,
		groups: groupRows
	};
};

// ---------------------------------------------------------------------------
// Actions — every one is `manage_school` on this school, and every row it touches
// is re-checked to belong to this school.
// ---------------------------------------------------------------------------

const roomSchema = z.object({
	name: z.string().trim().min(1, 'required').max(60, 'too_long'),
	block: z
		.string()
		.trim()
		.max(30, 'too_long')
		.transform((v) => v || null),
	floor: z
		.string()
		.trim()
		.regex(/^(-?\d{1,2})?$/, 'floor_format')
		.transform((v) => (v === '' ? null : Number(v)))
});

const groupSchema = z.object({
	name: z.string().trim().min(1, 'required').max(60, 'too_long'),
	color: z.enum(groupColors, 'required')
});

async function begin(event: RequestEvent) {
	const id = schoolId(event.params as { id: string });
	authorize(event.locals, 'manage_school', id);
	return { id, form: await event.request.formData() };
}

async function ownRoom(schoolId: string, roomId: string) {
	const [r] = await db
		.select({ id: room.id, name: room.name })
		.from(room)
		.where(and(eq(room.id, roomId), eq(room.schoolId, schoolId)));
	return r ?? null;
}

async function ownGroup(schoolId: string, groupId: string) {
	const [g] = await db
		.select({ id: deviceGroup.id, name: deviceGroup.name })
		.from(deviceGroup)
		.where(and(eq(deviceGroup.id, groupId), eq(deviceGroup.schoolId, schoolId)));
	return g ?? null;
}

/** True when every id is an active board of this school. */
async function ownBoards(schoolId: string, ids: string[]) {
	if (ids.length === 0) return true;
	const [{ n }] = await db
		.select({ n: count() })
		.from(device)
		.where(and(inArray(device.id, ids), eq(device.schoolId, schoolId), isNull(device.revokedAt)));
	return n === ids.length;
}

async function roomNameTaken(
	schoolId: string,
	name: string,
	block: string | null,
	exceptId?: string
) {
	const rows = await db
		.select({ id: room.id, name: room.name, block: room.block })
		.from(room)
		.where(and(eq(room.schoolId, schoolId), exceptId ? ne(room.id, exceptId) : undefined));
	const key = (s: string | null) => (s ?? '').toLocaleLowerCase('tr');
	return rows.some((r) => key(r.name) === key(name) && key(r.block) === key(block));
}

async function groupNameTaken(schoolId: string, name: string, exceptId?: string) {
	const rows = await db
		.select({ name: deviceGroup.name })
		.from(deviceGroup)
		.where(
			and(eq(deviceGroup.schoolId, schoolId), exceptId ? ne(deviceGroup.id, exceptId) : undefined)
		);
	return rows.some((r) => r.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
}

/** Group membership feeds power schedules / package policies: tell the gateway to recompute. */
async function pushConfig(deviceIds: string[]) {
	if (deviceIds.length === 0) return;
	try {
		await control({ type: 'config', deviceIds });
	} catch (err) {
		console.error('config push failed', err);
	}
}

export const actions: Actions = {
	updateSchool: async (event) => {
		const { id, form } = await begin(event);
		return updateSchool(event, id, form);
	},

	createRoom: async (event) => {
		const { id, form } = await begin(event);
		const parsed = parseForm(roomSchema, form);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		const data = parsed.data;
		if (await roomNameTaken(id, data.name, data.block))
			return fail(400, { errors: { name: 'name_taken' } });
		const [r] = await db
			.insert(room)
			.values({ schoolId: id, ...data })
			.returning({ id: room.id });
		await audit(event, 'room.create', { type: 'room', id: r.id }, { schoolId: id, ...data });
		return { id: r.id };
	},

	updateRoom: async (event) => {
		const { id, form } = await begin(event);
		const roomId = formId(form, 'roomId');
		if (!(await ownRoom(id, roomId))) return fail(404, { message: 'not_found' });
		const parsed = parseForm(roomSchema, form);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		const data = parsed.data;
		if (await roomNameTaken(id, data.name, data.block, roomId))
			return fail(400, { errors: { name: 'name_taken' } });
		await db.update(room).set(data).where(eq(room.id, roomId));
		await audit(event, 'room.update', { type: 'room', id: roomId }, { schoolId: id, ...data });
		return { id: roomId };
	},

	deleteRoom: async (event) => {
		const { id, form } = await begin(event);
		const roomId = formId(form, 'roomId');
		const r = await ownRoom(id, roomId);
		if (!r) return fail(404, { message: 'not_found' });
		// Boards in the room are kept and become unassigned (FK: on delete set null).
		const [{ n }] = await db.select({ n: count() }).from(device).where(eq(device.roomId, roomId));
		await db.delete(room).where(eq(room.id, roomId));
		await audit(
			event,
			'room.delete',
			{ type: 'room', id: roomId },
			{ schoolId: id, name: r.name, boards: n }
		);
		return { id: roomId };
	},

	assignBoards: async (event) => {
		const { id, form } = await begin(event);
		const deviceIds = formIds(form, 'deviceId');
		if (deviceIds.length === 0) return fail(400, { message: 'no_selection' });
		const rawRoom = String(form.get('roomId') ?? '');
		const roomId = rawRoom === '' ? null : formId(form, 'roomId');
		if (roomId && !(await ownRoom(id, roomId))) return fail(404, { message: 'not_found' });
		if (!(await ownBoards(id, deviceIds))) return fail(400, { message: 'foreign_board' });
		await db.update(device).set({ roomId }).where(inArray(device.id, deviceIds));
		await audit(event, 'device.assign_room', roomId ? { type: 'room', id: roomId } : undefined, {
			schoolId: id,
			roomId,
			deviceIds
		});
		return { count: deviceIds.length };
	},

	createGroup: async (event) => {
		const { id, form } = await begin(event);
		const parsed = parseForm(groupSchema, form);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		if (await groupNameTaken(id, parsed.data.name))
			return fail(400, { errors: { name: 'name_taken' } });
		const deviceIds = formIds(form, 'deviceId');
		if (!(await ownBoards(id, deviceIds))) return fail(400, { message: 'foreign_board' });
		const [g] = await db
			.insert(deviceGroup)
			.values({ schoolId: id, ...parsed.data })
			.returning({ id: deviceGroup.id });
		if (deviceIds.length)
			await db
				.insert(deviceGroupMember)
				.values(deviceIds.map((deviceId) => ({ groupId: g.id, deviceId })));
		await audit(
			event,
			'group.create',
			{ type: 'group', id: g.id },
			{
				schoolId: id,
				...parsed.data,
				deviceIds
			}
		);
		await pushConfig(deviceIds);
		return { id: g.id };
	},

	updateGroup: async (event) => {
		const { id, form } = await begin(event);
		const groupId = formId(form, 'groupId');
		if (!(await ownGroup(id, groupId))) return fail(404, { message: 'not_found' });
		const parsed = parseForm(groupSchema, form);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		if (await groupNameTaken(id, parsed.data.name, groupId))
			return fail(400, { errors: { name: 'name_taken' } });
		await db.update(deviceGroup).set(parsed.data).where(eq(deviceGroup.id, groupId));
		await audit(
			event,
			'group.update',
			{ type: 'group', id: groupId },
			{ schoolId: id, ...parsed.data }
		);
		return { id: groupId };
	},

	deleteGroup: async (event) => {
		const { id, form } = await begin(event);
		const groupId = formId(form, 'groupId');
		const g = await ownGroup(id, groupId);
		if (!g) return fail(404, { message: 'not_found' });
		const members = await db
			.select({ id: deviceGroupMember.deviceId })
			.from(deviceGroupMember)
			.where(eq(deviceGroupMember.groupId, groupId));
		await db.delete(deviceGroup).where(eq(deviceGroup.id, groupId));
		await audit(
			event,
			'group.delete',
			{ type: 'group', id: groupId },
			{
				schoolId: id,
				name: g.name,
				members: members.length
			}
		);
		await pushConfig(members.map((mb) => mb.id));
		return { id: groupId };
	},

	setGroupMembers: async (event) => {
		const { id, form } = await begin(event);
		const groupId = formId(form, 'groupId');
		if (!(await ownGroup(id, groupId))) return fail(404, { message: 'not_found' });
		const next = formIds(form, 'deviceId');
		if (!(await ownBoards(id, next))) return fail(400, { message: 'foreign_board' });
		const current = (
			await db
				.select({ id: deviceGroupMember.deviceId })
				.from(deviceGroupMember)
				.where(eq(deviceGroupMember.groupId, groupId))
		).map((r) => r.id);
		const added = next.filter((d) => !current.includes(d));
		const removed = current.filter((d) => !next.includes(d));
		if (removed.length)
			await db
				.delete(deviceGroupMember)
				.where(
					and(eq(deviceGroupMember.groupId, groupId), inArray(deviceGroupMember.deviceId, removed))
				);
		if (added.length)
			await db
				.insert(deviceGroupMember)
				.values(added.map((deviceId) => ({ groupId, deviceId })))
				.onConflictDoNothing();
		await audit(
			event,
			'group.members',
			{ type: 'group', id: groupId },
			{ schoolId: id, added, removed }
		);
		await pushConfig([...added, ...removed]);
		return { added: added.length, removed: removed.length };
	}
};
