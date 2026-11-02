// Feedback → Telegram.
//
// The console records every submission as an audit entry (`feedback.create`) and then relays
// it. The bot token and chat are resolved in this order:
//   1. the connection saved from the console (app_setting `feedback.telegram`),
//   2. `TELEGRAM_BOT_TOKEN` plus `FEEDBACK_TELEGRAM_CHAT_ID`,
//   3. `TELEGRAM_BOT_TOKEN` plus the first enabled Telegram notification channel.
// Saving from the console only stores the token in the database, never in the repository, and
// validates it with getMe before accepting it.
import { and, asc, eq } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { appSetting, notificationChannel } from './db/schema';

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

export type FeedbackConnection = {
	token: string;
	chatId: string;
	bot: string;
};

const SETTING_KEY = 'feedback';

/** The connection saved from the console (empty strings when nothing is stored). */
export async function savedTelegramConnection(): Promise<Partial<FeedbackConnection>> {
	const [row] = await db.select().from(appSetting).where(eq(appSetting.key, SETTING_KEY));
	const value = (row?.value ?? {}) as { telegram?: Partial<FeedbackConnection> };
	const telegram = value.telegram ?? {};
	return {
		token: typeof telegram.token === 'string' ? telegram.token.trim() : '',
		chatId: typeof telegram.chatId === 'string' ? telegram.chatId.trim() : '',
		bot: typeof telegram.bot === 'string' ? telegram.bot.trim() : ''
	};
}

async function channelChatId(): Promise<string> {
	const [channel] = await db
		.select({ config: notificationChannel.config })
		.from(notificationChannel)
		.where(and(eq(notificationChannel.kind, 'telegram'), eq(notificationChannel.enabled, true)))
		.orderBy(asc(notificationChannel.createdAt))
		.limit(1);
	return channel ? String((channel.config as { chatId?: unknown }).chatId ?? '').trim() : '';
}

/** Bot token and chat id, or a reason why feedback cannot be relayed. */
export async function telegramTarget(): Promise<
	{ token: string; chatId: string; source: 'settings' | 'env' } | { error: string }
> {
	const saved = await savedTelegramConnection();
	const envToken = env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
	const token = saved.token || envToken;
	if (!token) return { error: 'telegram_token_missing' };
	const chatId =
		saved.chatId || (env.FEEDBACK_TELEGRAM_CHAT_ID?.trim() ?? '') || (await channelChatId());
	if (!chatId) return { error: 'telegram_chat_missing' };
	return { token, chatId, source: saved.token ? 'settings' : 'env' };
}

/** What the page tells the user before they write anything. */
export async function feedbackStatus(): Promise<{
	ready: boolean;
	reason: string | null;
	source: 'settings' | 'env' | null;
	bot: string | null;
	chatId: string | null;
}> {
	const target = await telegramTarget();
	if ('error' in target) {
		return { ready: false, reason: target.error, source: null, bot: null, chatId: null };
	}
	const saved = target.source === 'settings' ? await savedTelegramConnection() : {};
	return {
		ready: true,
		reason: null,
		source: target.source,
		bot: saved.bot || null,
		chatId: target.chatId
	};
}

function maskToken(text: string, token: string): string {
	return token ? text.replaceAll(token, '***') : text;
}

/** Ask Telegram who the token belongs to. Never returns the token itself. */
export async function verifyBotToken(
	token: string
): Promise<{ ok: true; username: string } | { ok: false; error: string }> {
	try {
		const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
			signal: AbortSignal.timeout(10_000)
		});
		const body = (await res.json().catch(() => null)) as {
			ok?: boolean;
			result?: { username?: unknown };
			description?: unknown;
		} | null;
		if (!res.ok || body?.ok !== true) {
			const detail =
				typeof body?.description === 'string' ? body.description : `HTTP ${res.status}`;
			return { ok: false, error: maskToken(detail.slice(0, 160), token) };
		}
		const username = typeof body.result?.username === 'string' ? body.result.username : '';
		return { ok: true, username };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { ok: false, error: maskToken(msg.slice(0, 160), token) };
	}
}

/** Store a verified bot token and chat id in the console settings. */
export async function saveTelegramConnection(connection: FeedbackConnection) {
	const [row] = await db.select().from(appSetting).where(eq(appSetting.key, SETTING_KEY));
	const value = { ...((row?.value as Record<string, unknown>) ?? {}), telegram: connection };
	await db
		.insert(appSetting)
		.values({ key: SETTING_KEY, value })
		.onConflictDoUpdate({ target: appSetting.key, set: { value } });
}

/** Forget the console connection; env/channel fallbacks apply again. */
export async function clearTelegramConnection() {
	await db.delete(appSetting).where(eq(appSetting.key, SETTING_KEY));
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
			return { ok: false, error: maskToken(`HTTP ${res.status}: ${detail}`, target.token) };
		}
		return { ok: true };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { ok: false, error: maskToken(msg, target.token) };
	}
}
