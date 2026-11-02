import { and, desc, eq, sql } from 'drizzle-orm';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { auditLog, school } from '$lib/server/db/schema';
import {
	feedbackKinds,
	feedbackStatus,
	sendFeedbackToTelegram,
	type FeedbackKind
} from '$lib/server/feedback';
import { authorize } from '$lib/server/rbac';
import type { Actions, PageServerLoad } from './$types';

const ACTION = 'feedback.create';
const MAX_MESSAGE = 4000;
const MIN_MESSAGE = 10;

type Details = {
	kind?: FeedbackKind;
	message?: string;
	page?: string | null;
	userName?: string | null;
	schoolName?: string | null;
	delivered?: boolean;
	error?: string | null;
};

/**
 * Feedback lives in the audit log: it is an event with a school, an author and a timestamp, and
 * reusing that table means no extra migration and the same school scoping as everything else.
 */
export const load: PageServerLoad = async ({ locals, cookies }) => {
	const scope = authorize(locals, 'view');
	const isAdmin = scope.role === 'superadmin';
	const rows = await db
		.select({
			id: auditLog.id,
			ts: auditLog.ts,
			details: auditLog.details,
			userName: auditLog.userEmail,
			schoolId: auditLog.schoolId
		})
		.from(auditLog)
		.where(
			isAdmin
				? eq(auditLog.action, ACTION)
				: and(eq(auditLog.action, ACTION), eq(auditLog.userId, scope.userId))
		)
		.orderBy(desc(auditLog.ts))
		.limit(isAdmin ? 50 : 20);

	return {
		status: await feedbackStatus(),
		entries: rows.map((r) => {
			const d = (r.details ?? {}) as Details;
			return {
				id: r.id,
				ts: r.ts,
				kind: (feedbackKinds.includes(d.kind as FeedbackKind)
					? d.kind
					: 'other') as FeedbackKind,
				message: d.message ?? '',
				page: d.page ?? null,
				userName: d.userName ?? r.userName ?? null,
				schoolName: d.schoolName ?? null,
				delivered: d.delivered !== false,
				error: d.error ?? null
			};
		}),
		admin: isAdmin
	};
};

export const actions: Actions = {
	submit: async (event) => {
		const scope = authorize(event.locals, 'view');
		const form = await event.request.formData();
		const kind = String(form.get('kind') ?? 'other') as FeedbackKind;
		const message = String(form.get('message') ?? '').trim();
		const page = String(form.get('page') ?? '')
			.trim()
			.slice(0, 200);

		if (!feedbackKinds.includes(kind)) return fail(400, { ok: false, error: 'invalid_kind' });
		if (message.length < MIN_MESSAGE || message.length > MAX_MESSAGE) {
			return fail(400, { ok: false, error: 'invalid_message' });
		}

		const schoolId = selectedSchoolId(event.cookies, scope);
		let schoolName: string | null = null;
		if (schoolId) {
			const [s] = await db
				.select({ name: school.name })
				.from(school)
				.where(eq(school.id, schoolId));
			schoolName = s?.name ?? null;
		}
		const userName = event.locals.user?.name ?? null;

		// Stored first: a Telegram outage must never lose what the user wrote.
		const [row] = await db
			.insert(auditLog)
			.values({
				userId: scope.userId,
				userEmail: scope.email,
				action: ACTION,
				schoolId,
				details: { kind, message, page: page || null, userName, schoolName, delivered: false }
			})
			.returning({ id: auditLog.id });

		const result = await sendFeedbackToTelegram({
			kind,
			message,
			page: page || null,
			userName,
			userEmail: scope.email,
			schoolName
		});
		await db
			.update(auditLog)
			.set({
				details: sql`${auditLog.details} || ${JSON.stringify({
					delivered: result.ok,
					error: result.ok ? null : result.error
				})}::jsonb`
			})
			.where(eq(auditLog.id, row.id));

		return { ok: true, delivered: result.ok, error: result.ok ? null : result.error };
	}
};
