import { and, eq, inArray } from 'drizzle-orm';
import type { AgentConfig, PowerSchedule } from '../../protocol';
import type { Db } from '../db/client';
import { device, deviceGroupMember, powerScheduleTable } from '../db/schema/fleet';
import { getAgentSettings } from './settings';

type ScheduleRow = {
	schoolId: string | null;
	groupId: string | null;
	schedule: PowerSchedule;
	createdAt: Date;
};

/** Most specific schedule wins: device group > school > global. Newest wins within a tier. */
export function pickSchedule(
	rows: ScheduleRow[],
	dev: { schoolId: string; groupIds: string[] }
): PowerSchedule | null {
	const newest = (xs: ScheduleRow[]) =>
		xs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.schedule ?? null;
	return (
		newest(rows.filter((r) => r.groupId && dev.groupIds.includes(r.groupId))) ??
		newest(rows.filter((r) => !r.groupId && r.schoolId === dev.schoolId)) ??
		newest(rows.filter((r) => !r.groupId && !r.schoolId))
	);
}

/** Build the agent config for each device id (missing/revoked devices are skipped). */
export async function buildAgentConfigs(
	db: Db,
	deviceIds: string[],
	signingPublicKey: string
): Promise<Map<string, AgentConfig>> {
	const out = new Map<string, AgentConfig>();
	if (deviceIds.length === 0) return out;
	const [settings, devices, memberships, schedules] = await Promise.all([
		getAgentSettings(db),
		db
			.select({ id: device.id, schoolId: device.schoolId })
			.from(device)
			.where(inArray(device.id, deviceIds)),
		db.select().from(deviceGroupMember).where(inArray(deviceGroupMember.deviceId, deviceIds)),
		db
			.select()
			.from(powerScheduleTable)
			.where(and(eq(powerScheduleTable.enabled, true)))
	]);
	for (const d of devices) {
		const groupIds = memberships.filter((m) => m.deviceId === d.id).map((m) => m.groupId);
		out.set(d.id, {
			heartbeatSec: settings.heartbeatSec,
			telemetrySec: settings.telemetrySec,
			inventorySec: settings.inventorySec,
			remoteConsentRequired: settings.remoteConsentRequired,
			signingPublicKey,
			powerSchedule: pickSchedule(schedules, { schoolId: d.schoolId, groupIds })
		});
	}
	return out;
}
