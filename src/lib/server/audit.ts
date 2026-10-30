import type { RequestEvent } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from './db';
import {
	alert,
	alertRule,
	auditLog,
	device,
	deviceGroup,
	enrollmentToken,
	job,
	packagePolicy,
	room,
	userSchool
} from './db/schema';

/** What an audited action was performed on, and the school it belongs to when the caller knows. */
export type AuditTarget = { type: string; id: string; schoolId?: string | null };

/**
 * Write one audit entry.
 *
 * Every entry carries the school it belongs to, because that is the only thing a school admin's
 * view may be filtered by. The school comes from the target when it has one (a board, room,
 * group, alert, invite), from the actor when they belong to exactly one school, and stays empty
 * for organisation-wide actions, which only superadmins see.
 */
export async function audit(
	event: Pick<RequestEvent, 'locals' | 'getClientAddress'>,
	action: string,
	target?: AuditTarget,
	details?: Record<string, unknown>
) {
	let ip: string | null = null;
	try {
		ip = event.getClientAddress();
	} catch {
		// not available in some contexts (e.g. prerender)
	}
	await db.insert(auditLog).values({
		userId: event.locals.scope?.userId ?? null,
		userEmail: event.locals.scope?.email ?? null,
		action,
		targetType: target?.type,
		targetId: target?.id,
		schoolId: await schoolOfTarget(target, event.locals.scope?.schoolIds ?? null),
		details,
		ip
	});
}

/** Postgres casts these columns to uuid, so a loose pattern would make the insert fail. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The school an entry belongs to; null means "organisation-wide" (superadmin-only). */
export async function schoolOfTarget(
	target: AuditTarget | undefined,
	actorSchools: string[] | null
): Promise<string | null> {
	if (!target) return actorSchools && actorSchools.length === 1 ? actorSchools[0] : null;
	if (target.schoolId !== undefined) return target.schoolId;
	if (!UUID.test(target.id)) return fallback(actorSchools);

	switch (target.type) {
		case 'school':
			return target.id;
		case 'device':
			return first(
				await db.select({ schoolId: device.schoolId }).from(device).where(eq(device.id, target.id))
			);
		case 'room':
			return first(
				await db.select({ schoolId: room.schoolId }).from(room).where(eq(room.id, target.id))
			);
		case 'group':
			return first(
				await db
					.select({ schoolId: deviceGroup.schoolId })
					.from(deviceGroup)
					.where(eq(deviceGroup.id, target.id))
			);
		case 'alert':
			return first(
				await db
					.select({ schoolId: device.schoolId })
					.from(alert)
					.innerJoin(device, eq(device.id, alert.deviceId))
					.where(eq(alert.id, target.id))
			);
		case 'enrollment_token':
			return first(
				await db
					.select({ schoolId: enrollmentToken.schoolId })
					.from(enrollmentToken)
					.where(eq(enrollmentToken.id, target.id))
			);
		case 'alert_rule':
			return first(
				await db
					.select({ schoolId: alertRule.schoolId })
					.from(alertRule)
					.where(eq(alertRule.id, target.id))
			);
		case 'package_policy': {
			const [row] = await db
				.select({ schoolId: packagePolicy.schoolId, groupId: packagePolicy.groupId })
				.from(packagePolicy)
				.where(eq(packagePolicy.id, target.id));
			if (row?.schoolId) return row.schoolId;
			if (row?.groupId) {
				return first(
					await db
						.select({ schoolId: deviceGroup.schoolId })
						.from(deviceGroup)
						.where(eq(deviceGroup.id, row.groupId))
				);
			}
			return fallback(actorSchools);
		}
		case 'job': {
			// A job carries its own target: a school list, rooms or boards.
			const [row] = await db.select({ target: job.target }).from(job).where(eq(job.id, target.id));
			const t = row?.target as {
				schoolIds?: string[];
				roomIds?: string[];
				deviceIds?: string[];
			} | null;
			if (t?.schoolIds?.length === 1) return t.schoolIds[0];
			if (t?.roomIds?.length === 1)
				return first(
					await db.select({ schoolId: room.schoolId }).from(room).where(eq(room.id, t.roomIds[0]))
				);
			if (t?.deviceIds?.length === 1)
				return first(
					await db
						.select({ schoolId: device.schoolId })
						.from(device)
						.where(eq(device.id, t.deviceIds[0]))
				);
			return fallback(actorSchools);
		}
	}
	return fallback(actorSchools);
}

/** The school a user belongs to, when they belong to exactly one. */
export async function schoolForUser(userId: string): Promise<string | null> {
	const rows = await db
		.select({ schoolId: userSchool.schoolId })
		.from(userSchool)
		.where(eq(userSchool.userId, userId));
	return rows.length === 1 ? rows[0].schoolId : null;
}

function fallback(actorSchools: string[] | null) {
	return actorSchools && actorSchools.length === 1 ? actorSchools[0] : null;
}

/** The school a job/automation target list belongs to, when it names exactly one. */
export async function schoolOfJobTarget(
	t: { schoolIds?: string[]; roomIds?: string[]; deviceIds?: string[] } | null | undefined
): Promise<string | null> {
	if (!t) return null;
	if (t.schoolIds?.length === 1) return t.schoolIds[0];
	if (t.roomIds?.length === 1) {
		return first(
			await db.select({ schoolId: room.schoolId }).from(room).where(eq(room.id, t.roomIds[0]))
		);
	}
	if (t.deviceIds?.length === 1) {
		return first(
			await db
				.select({ schoolId: device.schoolId })
				.from(device)
				.where(eq(device.id, t.deviceIds[0]))
		);
	}
	return null;
}

function first(rows: { schoolId: string | null }[]): string | null {
	return rows[0]?.schoolId ?? null;
}
