import { and, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { device, deviceGroupMember, type JobTarget } from '../db/schema/fleet';

/**
 * Resolve a job target selector to active device ids, restricted to `allowedSchoolIds`
 * (null = unrestricted, i.e. superadmin). A device matches if it matches ANY selector.
 */
export async function resolveTargets(
	db: Db,
	target: JobTarget,
	allowedSchoolIds: string[] | null
): Promise<string[]> {
	const clauses: SQL[] = [];
	if (target.deviceIds?.length) clauses.push(inArray(device.id, target.deviceIds));
	if (target.schoolIds?.length) clauses.push(inArray(device.schoolId, target.schoolIds));
	if (target.roomIds?.length) clauses.push(inArray(device.roomId, target.roomIds));
	if (target.groupIds?.length) {
		const members = await db
			.select({ id: deviceGroupMember.deviceId })
			.from(deviceGroupMember)
			.where(inArray(deviceGroupMember.groupId, target.groupIds));
		if (members.length)
			clauses.push(
				inArray(
					device.id,
					members.map((m) => m.id)
				)
			);
	}
	if (clauses.length === 0) return [];
	if (allowedSchoolIds && allowedSchoolIds.length === 0) return [];
	const rows = await db
		.select({ id: device.id })
		.from(device)
		.where(
			and(
				or(...clauses),
				isNull(device.revokedAt),
				allowedSchoolIds ? inArray(device.schoolId, allowedSchoolIds) : undefined
			)
		);
	return rows.map((r) => r.id);
}
