import type { RequestEvent } from '@sveltejs/kit';
import { db } from './db';
import { auditLog } from './db/schema';

export async function audit(
	event: Pick<RequestEvent, 'locals' | 'getClientAddress'>,
	action: string,
	target?: { type: string; id: string },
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
		details,
		ip
	});
}
