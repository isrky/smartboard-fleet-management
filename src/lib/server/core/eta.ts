// ETA Kayıt: MEB's registry of which school and classroom each board is in. The agent
// reports the registry entry; here we map its free-text classroom onto our rooms.
import { eq } from 'drizzle-orm';
import type { EtaRegistration } from '../../protocol';
import type { Db } from '../db/client';
import { device, room, school } from '../db/schema/fleet';

/** Key for matching a typed classroom name ("9-A ", "9 - a") against room names. */
export function roomKey(name: string): string {
	return name
		.toLocaleLowerCase('tr')
		.replace(/\s*([-/.])\s*/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Kurum kodları are numeric; tolerate leading zeros and whitespace on either side. */
export function sameSchoolCode(
	a: string | null | undefined,
	b: string | null | undefined
): boolean {
	const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/^0+/, '');
	return norm(a) !== '' && norm(a) === norm(b);
}

/** The classroom the registry puts this board in, if it is usable for the given school. */
export function etaClassroom(
	reg: EtaRegistration | null | undefined,
	schoolCode: string | null | undefined
): string | null {
	if (!reg?.registered || !reg.unitName.trim()) return null;
	return sameSchoolCode(reg.schoolCode, schoolCode) ? reg.unitName.trim() : null;
}

/** A board's ETA Kayıt entry, checked against its school and current room. */
export function etaView(
	reg: EtaRegistration | null,
	schoolCode: string | null | undefined,
	roomName: string | null
) {
	if (!reg) return null;
	const schoolMatches = sameSchoolCode(reg.schoolCode, schoolCode);
	const unit = reg.unitName.trim();
	return {
		...reg,
		schoolMatches,
		inRoom: !!unit && roomName != null && roomKey(unit) === roomKey(roomName),
		applicable: reg.registered && schoolMatches && !!unit
	};
}

export type EtaApplyResult = { roomId: string; roomName: string; created: boolean };

/**
 * Put the device in the room its ETA Kayıt entry names, creating the room when the school
 * has none by that name. Without `overwrite` a device that already has a room is left alone.
 * Returns null when nothing changed.
 */
export async function applyEtaRoom(
	db: Db,
	deviceId: string,
	{ overwrite = false } = {}
): Promise<EtaApplyResult | null> {
	return db.transaction(async (tx) => {
		const [d] = await tx
			.select({
				schoolId: device.schoolId,
				roomId: device.roomId,
				reg: device.etaRegistration,
				schoolCode: school.code
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.where(eq(device.id, deviceId))
			.for('update', { of: device });
		if (!d || (d.roomId && !overwrite)) return null;
		const name = etaClassroom(d.reg, d.schoolCode);
		if (!name) return null;

		const rooms = await tx
			.select({ id: room.id, name: room.name })
			.from(room)
			.where(eq(room.schoolId, d.schoolId));
		let target = rooms.find((r) => roomKey(r.name) === roomKey(name));
		let created = false;
		if (!target) {
			[target] = await tx
				.insert(room)
				.values({ schoolId: d.schoolId, name })
				.returning({ id: room.id, name: room.name });
			created = true;
		}
		if (target.id === d.roomId) return null;

		await tx.update(device).set({ roomId: target.id }).where(eq(device.id, deviceId));
		return { roomId: target.id, roomName: target.name, created };
	});
}
