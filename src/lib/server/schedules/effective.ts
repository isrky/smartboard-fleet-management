// "Which power schedule does board X actually get?" — same resolution as the gateway's agent config.
import { and, eq, isNull } from 'drizzle-orm';
import type { PowerSchedule } from '$lib/protocol';
import { pickSchedule } from '../core/agent-config';
import { db } from '../db';
import {
	device,
	deviceGroup,
	deviceGroupMember,
	powerScheduleTable,
	room,
	school
} from '../db/schema';
import { schoolFilter, type Scope } from '../rbac';

export type ScheduleTier = 'group' | 'school' | 'global';

export type EffectiveSchedule = {
	device: {
		id: string;
		name: string;
		schoolName: string;
		roomName: string | null;
		status: 'online' | 'offline';
	};
	groups: { id: string; name: string }[];
	winner: { id: string; name: string; tier: ScheduleTier; schedule: PowerSchedule } | null;
	/** Enabled candidates that apply to this board but lost (lower tier or older). */
	shadowed: { id: string; name: string; tier: ScheduleTier }[];
};

export function tierOf(row: { schoolId: string | null; groupId: string | null }): ScheduleTier {
	return row.groupId ? 'group' : row.schoolId ? 'school' : 'global';
}

export async function effectiveScheduleFor(
	scope: Scope,
	deviceId: string
): Promise<EffectiveSchedule | null> {
	const [dev] = await db
		.select({
			id: device.id,
			name: device.name,
			schoolId: device.schoolId,
			schoolName: school.name,
			roomName: room.name,
			status: device.status
		})
		.from(device)
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.where(
			and(eq(device.id, deviceId), isNull(device.revokedAt), schoolFilter(scope, device.schoolId))
		);
	if (!dev) return null;

	const [groups, rows] = await Promise.all([
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.where(eq(deviceGroupMember.deviceId, dev.id)),
		db.select().from(powerScheduleTable).where(eq(powerScheduleTable.enabled, true))
	]);
	const groupIds = groups.map((g) => g.id);
	const applicable = rows.filter(
		(r) =>
			(r.groupId && groupIds.includes(r.groupId)) ||
			(!r.groupId && r.schoolId === dev.schoolId) ||
			(!r.groupId && !r.schoolId)
	);
	// pickSchedule sorts in place; hand it a copy and identify the winner by object identity.
	const picked = pickSchedule([...applicable], { schoolId: dev.schoolId, groupIds });
	const win = picked ? applicable.find((r) => r.schedule === picked) : undefined;

	return {
		device: {
			id: dev.id,
			name: dev.name,
			schoolName: dev.schoolName,
			roomName: dev.roomName,
			status: dev.status
		},
		groups,
		winner: win ? { id: win.id, name: win.name, tier: tierOf(win), schedule: win.schedule } : null,
		shadowed: applicable
			.filter((r) => r.id !== win?.id)
			.map((r) => ({ id: r.id, name: r.name, tier: tierOf(r) }))
	};
}
