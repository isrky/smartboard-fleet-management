import type { RequestEvent } from '@sveltejs/kit';
import * as schools from './core/audit-school';
import { db } from './db';
import { auditLog } from './db/schema';

export type AuditTarget = schools.AuditTarget;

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

/** The school an entry belongs to; null means "organisation-wide" (superadmin-only). */
export const schoolOfTarget = (target: AuditTarget | undefined, actorSchools: string[] | null) =>
	schools.schoolOfTarget(db, target, actorSchools);

/** The school a user belongs to, when they belong to exactly one. */
export const schoolForUser = (userId: string) => schools.schoolForUser(db, userId);

/** The school a job/automation target list belongs to, when it names exactly one. */
export const schoolOfJobTarget = (target: Parameters<typeof schools.schoolOfJobTarget>[1]) =>
	schools.schoolOfJobTarget(db, target);
