// Feedback → Telegram.
//
// The console records every submission as an audit entry (`feedback.create`) and then relays
// it. Delivery uses the bot token that already powers the alert channels
// (`TELEGRAM_BOT_TOKEN`); the chat is either an explicit FEEDBACK_TELEGRAM_CHAT_ID or, when
// that is empty, the first enabled Telegram notification channel, so a school that already set
// up alerts needs no extra configuration.
import { and, asc, eq } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { notificationChannel } from './db/schema';

export const feedbackKinds = ['bug', 'idea', 'other'] as const;
export type FeedbackKind = (typeof feedbackKinds)[number];

export const KIND_LABEL: Record<FeedbackKind, string> = {
	bug: 'Hata',
	idea: 'Öneri',
	other: 'Diğer'
};

export type FeedbackToSend = {
	kind: FeedbackKind;
	message: string;
	page: string | null;
	userName: string | null;
	userEmail: string | null;
	schoolName: string | null;
};

/** Bot token and chat id, or a reason why feedback cannot be relayed. */
export async function telegramTarget(): Promise<
	{ token: string; chatId: string } | { error: string }
> {
	const token = env.TELEGRAM_BOT_TOKEN?.trim();
	if (!token) return { error: 'telegram_token_missing' };
	const fromEnv = env.FEEDBACK_TELEGRAM_CHAT_ID?.trim();
	if (fromEnv) return { token, chatId: fromEnv };
	const [channel] = await db
		.select({ config: notificationChannel.config })
		.from(notificationChannel)
		.where(and(eq(notificationChannel.kind, 'telegram'), eq(notificationChannel.enabled, true)))
		.orderBy(asc(notificationChannel.createdAt))
		.limit(1);
	const chatId = channel ? String((channel.config as { chatId?: unknown }).chatId ?? '') : '';
	if (!chatId) return { error: 'telegram_chat_missing' };
	return { token, chatId };
}

/** What the page tells the user before they write anything. */
export async function feedbackStatus(): Promise<{ ready: boolean; reason: string | null }> {
	const target = await telegramTarget();
	return 'error' in target ? { ready: false, reason: target.error } : { ready: true, reason: null };
}

export function formatFeedback(f: FeedbackToSend): string {
	const who = [f.userName, f.userEmail && `(${f.userEmail})`].filter(Boolean).join(' ');
	const lines = [
		`📝 Yeni geri bildirim · ${KIND_LABEL[f.kind]}`,
		who ? `👤 ${who}` : '👤 (oturum bilgisi yok)',
		f.schoolName ? `🏫 ${f.schoolName}` : null,
		f.page ? `🧭 ${f.page}` : null,
		'',
		f.message
	];
	return lines.filter((l) => l !== null).join('\n');
}

/** Send one submission. Never throws: the caller stores the error next to the entry. */
export async function sendFeedbackToTelegram(
	f: FeedbackToSend
): Promise<{ ok: true } | { ok: false; error: string }> {
	const target = await telegramTarget();
	if ('error' in target) return { ok: false, error: target.error };
	try {
		const res = await fetch(`https://api.telegram.org/bot${target.token}/sendMessage`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				chat_id: target.chatId,
				text: formatFeedback(f),
				disable_web_page_preview: true
			}),
			signal: AbortSignal.timeout(10_000)
		});
		if (!res.ok) {
			const detail = (await res.text()).slice(0, 200);
			// Telegram echoes the URL (with the token) on some failures; never store that.
			return { ok: false, error: `HTTP ${res.status}: ${detail}`.replaceAll(target.token, '***') };
		}
		return { ok: true };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { ok: false, error: msg.replaceAll(target.token, '***') };
	}
}
