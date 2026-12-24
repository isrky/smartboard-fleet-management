// Schools, their rooms and device groups (web: /schools, /schools/[id]).
import { and, asc, count, eq, inArray, isNull, ne, sql as dsql } from 'drizzle-orm';
import {
	groupSchema,
	parseForm,
	roomSchema,
	schoolSchema
} from '../../src/lib/server/schools/forms';
import { audit, can, db, pushConfig, requireAction, schema, type Scope } from './context';
import { fail, failForm, schoolWhere, toForm, uuidOrNull } from './http';
import { route, type Ctx, type Route } from './router';

const { device, deviceGroup, deviceGroupMember, room, school } = schema;

const lower = (s: string | null) => (s ?? '').toLocaleLowerCase('tr');

/** A school in the caller's scope. */
async function loadSchool(scope: Scope, schoolId: string) {
	const [row] = await db
		.select()
		.from(school)
		.where(and(eq(school.id, schoolId), schoolWhere(scope, school.id)));
	return row ?? fail(404, 'not_found');
}

/** Same, for changes to its rooms, groups and boards. */
async function manageSchool(scope: Scope, schoolId: string) {
	const row = await loadSchool(scope, schoolId);
	requireAction(scope, 'manage_school', row.id);
	return row;
}

async function list({ scope }: Ctx) {
	const [schools, rooms, groups, counts] = await Promise.all([
		db.select().from(school).where(schoolWhere(scope, school.id)).orderBy(asc(school.name)),
		db
			.select()
			.from(room)
			.where(schoolWhere(scope, room.schoolId))
			.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
		db
			.select()
			.from(deviceGroup)
			.where(schoolWhere(scope, deviceGroup.schoolId))
			.orderBy(asc(deviceGroup.name)),
		db
			.select({
				schoolId: device.schoolId,
				all: count(),
				total: dsql<number>`count(*) filter (where ${device.revokedAt} is null)`.mapWith(Number),
				online:
					dsql<number>`count(*) filter (where ${device.revokedAt} is null and ${device.status} = 'online')`.mapWith(
						Number
					)
			})
			.from(device)
			.where(schoolWhere(scope, device.schoolId))
			.groupBy(device.schoolId)
	]);
	const bySchool = new Map(counts.map((c) => [c.schoolId, c]));
	return {
		schools: schools.map((s) => ({
			...s,
			devices: bySchool.get(s.id)?.total ?? 0,
			online: bySchool.get(s.id)?.online ?? 0,
			/** Every board row, revoked ones included: a school that has any cannot be deleted. */
			deviceRows: bySchool.get(s.id)?.all ?? 0,
			rooms: rooms.filter((r) => r.schoolId === s.id),
			groups: groups.filter((g) => g.schoolId === s.id)
		})),
		canCreate: can(scope, 'manage_users')
	};
}

async function detail({ scope, p }: Ctx) {
	const row = await loadSchool(scope, p.id);
	const [rooms, groups, members, boards] = await Promise.all([
		db
			.select()
			.from(room)
			.where(eq(room.schoolId, row.id))
			.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
		db
			.select()
			.from(deviceGroup)
			.where(eq(deviceGroup.schoolId, row.id))
			.orderBy(asc(deviceGroup.name)),
		// Revoked boards keep their membership row but are not boards of the school any more.
		db
			.select({ groupId: deviceGroupMember.groupId, deviceId: deviceGroupMember.deviceId })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.innerJoin(device, eq(device.id, deviceGroupMember.deviceId))
			.where(and(eq(deviceGroup.schoolId, row.id), isNull(device.revokedAt))),
		db
			.select({
				id: device.id,
				name: device.name,
				hostname: device.hostname,
				status: device.status,
				roomId: device.roomId,
				roomName: room.name,
				etapVersion: device.etapVersion
			})
			.from(device)
			.leftJoin(room, eq(room.id, device.roomId))
			.where(and(eq(device.schoolId, row.id), isNull(device.revokedAt)))
			.orderBy(asc(device.name))
	]);
	return {
		school: row,
		rooms,
		groups: groups.map((g) => ({
			...g,
			members: members.filter((m) => m.groupId === g.id).map((m) => m.deviceId)
		})),
		boards,
		canManage: can(scope, 'manage_school', row.id),
		canDelete: can(scope, 'manage_users')
	};
}

async function save({ scope, ip, input, p }: Ctx) {
	const existing = p.id ? await manageSchool(scope, p.id) : null;
	if (!existing) requireAction(scope, 'manage_users');
	const parsed = parseForm(schoolSchema, toForm(input));
	if (!parsed.ok) return failForm('school', parsed.errors);
	const { data } = parsed;
	if (data.code) {
		const [taken] = await db
			.select({ id: school.id })
			.from(school)
			.where(and(eq(school.code, data.code), existing ? ne(school.id, existing.id) : undefined));
		if (taken) fail(409, 'school.code', 'code_taken');
	}
	if (existing) {
		await db.update(school).set(data).where(eq(school.id, existing.id));
		const changed = (Object.keys(data) as (keyof typeof data)[]).filter(
			(k) => data[k] !== existing[k]
		);
		await audit(
			scope,
			ip,
			'school.update',
			{ type: 'school', id: existing.id },
			{ name: data.name, changed }
		);
		return { id: existing.id };
	}
	const [row] = await db.insert(school).values(data).returning({ id: school.id });
	await audit(
		scope,
		ip,
		'school.create',
		{ type: 'school', id: row.id },
		{ name: data.name, code: data.code }
	);
	return { id: row.id };
}

async function remove({ scope, ip, p }: Ctx) {
	const row = await loadSchool(scope, p.id);
	const [{ n }] = await db.select({ n: count() }).from(device).where(eq(device.schoolId, row.id));
	if (n > 0) fail(409, 'school.has_devices');
	await db.delete(school).where(eq(school.id, row.id));
	await audit(
		scope,
		ip,
		'school.delete',
		// The entry cannot point at a school row that no longer exists.
		{ type: 'school', id: row.id, schoolId: null },
		{ name: row.name, code: row.code }
	);
	return { id: row.id };
}

// ---------------------------------------------------------------------------
// Rooms

async function loadRoom(schoolId: string, roomId: string) {
	const [row] = await db
		.select()
		.from(room)
		.where(and(eq(room.id, roomId), eq(room.schoolId, schoolId)));
	return row ?? fail(404, 'not_found');
}

async function saveRoomIn(c: Ctx, schoolId: string) {
	const { scope, ip, input, p } = c;
	await manageSchool(scope, schoolId);
	const existing = p.roomId ? await loadRoom(schoolId, p.roomId) : null;
	const parsed = parseForm(roomSchema, toForm(input));
	if (!parsed.ok) return failForm('room', parsed.errors);
	const { data } = parsed;
	const siblings = await db
		.select({ id: room.id, name: room.name, block: room.block })
		.from(room)
		.where(eq(room.schoolId, schoolId));
	const taken = siblings.some(
		(r) =>
			r.id !== existing?.id &&
			lower(r.name) === lower(data.name) &&
			lower(r.block) === lower(data.block)
	);
	if (taken) fail(409, 'room.name', 'name_taken');
	if (existing) {
		await db.update(room).set(data).where(eq(room.id, existing.id));
		await audit(scope, ip, 'room.update', { type: 'room', id: existing.id }, { schoolId, ...data });
		return { id: existing.id };
	}
	const [row] = await db
		.insert(room)
		.values({ schoolId, ...data })
		.returning({ id: room.id });
	await audit(scope, ip, 'room.create', { type: 'room', id: row.id }, { schoolId, ...data });
	return { id: row.id };
}

const saveRoom = (c: Ctx) => saveRoomIn(c, c.p.id);
/** Older app versions send the school in the body. */
const saveRoomByBody = (c: Ctx) =>
	saveRoomIn(c, uuidOrNull(c.input.schoolId) ?? fail(400, 'invalid_school'));

async function deleteRoom({ scope, ip, p }: Ctx) {
	await manageSchool(scope, p.id);
	const row = await loadRoom(p.id, p.roomId);
	// Boards in the room are kept and become unassigned.
	const [{ n }] = await db.select({ n: count() }).from(device).where(eq(device.roomId, row.id));
	await db.delete(room).where(eq(room.id, row.id));
	await audit(
		scope,
		ip,
		'room.delete',
		{ type: 'room', id: row.id, schoolId: p.id },
		{ schoolId: p.id, name: row.name, boards: n }
	);
	return { id: row.id };
}

/** Ids from the request; anything that is not an active board of this school is refused. */
async function ownBoards(schoolId: string, value: unknown): Promise<string[]> {
	const raw = Array.isArray(value) ? value : [];
	const ids = [...new Set(raw)].map((v) => uuidOrNull(v) ?? fail(400, 'foreign_board'));
	if (ids.length === 0) return [];
	const [{ n }] = await db
		.select({ n: count() })
		.from(device)
		.where(and(inArray(device.id, ids), eq(device.schoolId, schoolId), isNull(device.revokedAt)));
	if (n !== ids.length) fail(400, 'foreign_board');
	return ids;
}

async function assign({ scope, ip, input, p }: Ctx) {
	await manageSchool(scope, p.id);
	const deviceIds = await ownBoards(p.id, input.deviceIds);
	if (deviceIds.length === 0) fail(400, 'no_selection');
	const roomId = input.roomId
		? (await loadRoom(p.id, uuidOrNull(input.roomId) ?? fail(400, 'invalid_room'))).id
		: null;
	await db.update(device).set({ roomId }).where(inArray(device.id, deviceIds));
	await audit(
		scope,
		ip,
		'device.assign_room',
		roomId ? { type: 'room', id: roomId } : { type: 'school', id: p.id },
		{ schoolId: p.id, roomId, deviceIds }
	);
	return { count: deviceIds.length };
}

// ---------------------------------------------------------------------------
// Groups

async function loadGroup(schoolId: string, groupId: string) {
	const [row] = await db
		.select()
		.from(deviceGroup)
		.where(and(eq(deviceGroup.id, groupId), eq(deviceGroup.schoolId, schoolId)));
	return row ?? fail(404, 'not_found');
}

/** The app edits a group's name, colour and boards in one form, so they are saved together. */
async function saveGroup({ scope, ip, input, p }: Ctx) {
	const schoolId = p.id;
	await manageSchool(scope, schoolId);
	const existing = p.groupId ? await loadGroup(schoolId, p.groupId) : null;
	const parsed = parseForm(groupSchema, toForm(input));
	if (!parsed.ok) return failForm('group', parsed.errors);
	const { data } = parsed;
	const siblings = await db
		.select({ id: deviceGroup.id, name: deviceGroup.name })
		.from(deviceGroup)
		.where(eq(deviceGroup.schoolId, schoolId));
	if (siblings.some((g) => g.id !== existing?.id && lower(g.name) === lower(data.name)))
		fail(409, 'group.name', 'name_taken');
	const deviceIds = await ownBoards(schoolId, input.deviceIds);

	if (!existing) {
		const id = await db.transaction(async (tx) => {
			const [row] = await tx
				.insert(deviceGroup)
				.values({ schoolId, ...data })
				.returning({ id: deviceGroup.id });
			if (deviceIds.length)
				await tx
					.insert(deviceGroupMember)
					.values(deviceIds.map((deviceId) => ({ groupId: row.id, deviceId })));
			return row.id;
		});
		await audit(scope, ip, 'group.create', { type: 'group', id }, { schoolId, ...data, deviceIds });
		await pushConfig(deviceIds);
		return { id };
	}

	const groupId = existing.id;
	const { added, removed } = await db.transaction(async (tx) => {
		await tx.update(deviceGroup).set(data).where(eq(deviceGroup.id, groupId));
		// Without a board list only the name and colour change.
		if (!Array.isArray(input.deviceIds)) return { added: [], removed: [] };
		const current = (
			await tx
				.select({ id: deviceGroupMember.deviceId })
				.from(deviceGroupMember)
				.where(eq(deviceGroupMember.groupId, groupId))
		).map((m) => m.id);
		const added = deviceIds.filter((d) => !current.includes(d));
		const removed = current.filter((d) => !deviceIds.includes(d));
		if (removed.length)
			await tx
				.delete(deviceGroupMember)
				.where(
					and(eq(deviceGroupMember.groupId, groupId), inArray(deviceGroupMember.deviceId, removed))
				);
		if (added.length)
			await tx
				.insert(deviceGroupMember)
				.values(added.map((deviceId) => ({ groupId, deviceId })))
				.onConflictDoNothing();
		return { added, removed };
	});
	if (existing.name !== data.name || existing.color !== data.color)
		await audit(scope, ip, 'group.update', { type: 'group', id: groupId }, { schoolId, ...data });
	if (added.length || removed.length) {
		await audit(
			scope,
			ip,
			'group.members',
			{ type: 'group', id: groupId },
			{ schoolId, added, removed }
		);
		// Boards that left the group need a new schedule as much as those that joined.
		await pushConfig([...added, ...removed]);
	}
	return { id: groupId };
}

async function deleteGroup({ scope, ip, p }: Ctx) {
	await manageSchool(scope, p.id);
	const row = await loadGroup(p.id, p.groupId);
	const members = await db
		.select({ id: deviceGroupMember.deviceId })
		.from(deviceGroupMember)
		.where(eq(deviceGroupMember.groupId, row.id));
	await db.delete(deviceGroup).where(eq(deviceGroup.id, row.id));
	await audit(
		scope,
		ip,
		'group.delete',
		{ type: 'group', id: row.id, schoolId: p.id },
		{ schoolId: p.id, name: row.name, members: members.length }
	);
	await pushConfig(members.map((m) => m.id));
	return { id: row.id };
}

export const schoolRoutes: Route[] = [
	route('GET', '/api/v1/schools', 'view', list),
	route('POST', '/api/v1/schools', 'manage_users', save),
	route('POST', '/api/v1/schools/rooms', 'manage_school', saveRoomByBody),
	route('GET', '/api/v1/schools/:id', 'view', detail),
	route('SAVE', '/api/v1/schools/:id', 'manage_school', save),
	route('DELETE', '/api/v1/schools/:id', 'manage_users', remove),
	route('POST', '/api/v1/schools/:id/rooms', 'manage_school', saveRoom),
	route('SAVE', '/api/v1/schools/:id/rooms/:roomId', 'manage_school', saveRoom),
	route('DELETE', '/api/v1/schools/:id/rooms/:roomId', 'manage_school', deleteRoom),
	route('POST', '/api/v1/schools/:id/groups', 'manage_school', saveGroup),
	route('SAVE', '/api/v1/schools/:id/groups/:groupId', 'manage_school', saveGroup),
	route('DELETE', '/api/v1/schools/:id/groups/:groupId', 'manage_school', deleteGroup),
	route('POST', '/api/v1/schools/:id/assign', 'manage_school', assign)
];
