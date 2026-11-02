import { and, desc, eq, sql } from 'drizzle-orm';
import { fail } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { auditLog, school } from '$lib/server/db/schema';
import {
	clearTelegramConnection,
	feedbackKinds,
	feedbackStatus,
	saveTelegramConnection,
	savedTelegramConnection,
	sendFeedbackToTelegram,
	verifyBotToken,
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
export const load: PageServerLoad = async ({ locals }) => {
	const scope = authorize(locals, 'view');
	const isAdmin = scope.role === 'superadmin';
	// Everyone, superadmins included, only sees their own submissions: the audit log is a
	// privileged view of other people's messages, so it must never be reused as a feed.
	const rows = await db
		.select({
			id: auditLog.id,
			ts: auditLog.ts,
			details: auditLog.details,
			userName: auditLog.userEmail,
			schoolId: auditLog.schoolId
		})
		.from(auditLog)
		.where(and(eq(auditLog.action, ACTION), eq(auditLog.userId, scope.userId)))
		.orderBy(desc(auditLog.ts))
		.limit(20);

	const status = await feedbackStatus();
	return {
		status: { ready: status.ready, reason: status.reason },
		// The token never leaves the server; only the bot handle and the chat are shown.
		telegram: isAdmin ? { source: status.source, bot: status.bot, chatId: status.chatId } : null,
		entries: rows.map((r) => {
			const d = (r.details ?? {}) as Details;
			return {
				id: r.id,
				ts: r.ts,
				kind: (feedbackKinds.includes(d.kind as FeedbackKind) ? d.kind : 'other') as FeedbackKind,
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
	},

	/** Remove one entry. Authors may delete their own; superadmins may delete any. */
	delete: async (event) => {
		const scope = authorize(event.locals, 'view');
		const form = await event.request.formData();
		const id = Number(form.get('id'));
		if (!Number.isSafeInteger(id) || id <= 0) return fail(400, { deleteError: 'invalid_id' });

		const [row] = await db
			.select({ userId: auditLog.userId })
			.from(auditLog)
			.where(and(eq(auditLog.id, id), eq(auditLog.action, ACTION)));
		if (!row) return fail(404, { deleteError: 'not_found' });

		const isAdmin = scope.role === 'superadmin';
		if (!isAdmin && row.userId !== scope.userId) return fail(403, { deleteError: 'forbidden' });

		await db.delete(auditLog).where(eq(auditLog.id, id));
		await audit(event, 'feedback.delete', { type: 'feedback', id: String(id) });
		return { deleted: true, id };
	},

	/** Superadmin: store the bot token/chat used for feedback delivery. */
	saveTelegram: async (event) => {
		const scope = authorize(event.locals, 'view');
		if (scope.role !== 'superadmin') return fail(403, { telegramError: 'forbidden' });

		const form = await event.request.formData();
		const typed = String(form.get('token') ?? '').trim();
		const chatId = String(form.get('chatId') ?? '').trim();
		const current = await savedTelegramConnection();
		// Keep the stored token when only the chat changes. A token from the server env is used
		// for verification but never copied into the database.
		const stored = typed || current.token || '';
		const token = stored || (env.TELEGRAM_BOT_TOKEN?.trim() ?? '');

		if (!token) return fail(400, { telegramError: 'token_required' });
		if (!/^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(chatId)) {
			return fail(400, { telegramError: 'invalid_chat' });
		}

		const bot = await verifyBotToken(token);
		if (!bot.ok) return fail(400, { telegramError: 'invalid_token', telegramDetail: bot.error });

		await saveTelegramConnection({ token: stored, chatId, bot: bot.username });
		await audit(event, 'feedback.telegram', undefined, { chatId, bot: bot.username });
		return { telegramSaved: true };
	},

	clearTelegram: async (event) => {
		const scope = authorize(event.locals, 'view');
		if (scope.role !== 'superadmin') return fail(403, { telegramError: 'forbidden' });
		await clearTelegramConnection();
		await audit(event, 'feedback.telegram', undefined, { cleared: true });
		return { telegramCleared: true };
	}
};
