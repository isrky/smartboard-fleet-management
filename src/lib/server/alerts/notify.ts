// "Send test" for notification channels, sent directly from the web server.
// Mirrors gateway/src/notify.ts (email via SMTP, Telegram bot, generic webhook) but reports errors
// back to the caller instead of only logging them.
import { env } from '$env/dynamic/private';
import nodemailer, { type Transporter } from 'nodemailer';
import { readChannelConfig } from './forms';

export type TestNotice = {
	subject: string;
	text: string;
	/** Extra fields for the webhook JSON body. */
	payload: Record<string, unknown>;
};

export type TestResult = { ok: true } | { ok: false; error: string };

let mailer: Transporter | null = null;
let mailerUrl = '';

function getMailer(): Transporter | null {
	const url = env.SMTP_URL?.trim();
	if (!url) return null;
	if (!mailer || mailerUrl !== url) {
		mailer = nodemailer.createTransport(url);
		mailerUrl = url;
	}
	return mailer;
}

async function post(url: string, body: unknown) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000)
	});
	if (!res.ok) {
		let detail = '';
		try {
			detail = (await res.text()).slice(0, 200);
		} catch {
			// ignore
		}
		throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
	}
}

export async function sendTest(
	channel: { kind: string; config: Record<string, unknown> },
	notice: TestNotice
): Promise<TestResult> {
	const cfg = readChannelConfig(channel.kind, channel.config);
	try {
		if (channel.kind === 'email') {
			const m = getMailer();
			if (!m) return { ok: false, error: 'smtp_missing' };
			if (!cfg.to.length) return { ok: false, error: 'no recipients' };
			await m.sendMail({
				from: env.SMTP_FROM || 'Tebeşir <fleet@localhost>',
				to: cfg.to,
				subject: notice.subject,
				text: notice.text
			});
		} else if (channel.kind === 'telegram') {
			const token = env.TELEGRAM_BOT_TOKEN?.trim();
			if (!token) return { ok: false, error: 'telegram_missing' };
			await post(`https://api.telegram.org/bot${token}/sendMessage`, {
				chat_id: cfg.chatId,
				text: `${notice.subject}\n${notice.text}`
			});
		} else if (channel.kind === 'webhook') {
			await post(cfg.url, { ...notice.payload, subject: notice.subject, test: true });
		} else {
			return { ok: false, error: `unknown channel kind ${channel.kind}` };
		}
		return { ok: true };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		// Never echo the bot token back to the browser.
		return {
			ok: false,
			error: env.TELEGRAM_BOT_TOKEN ? msg.replaceAll(env.TELEGRAM_BOT_TOKEN, '***') : msg
		};
	}
}

/** Which server-side prerequisites are configured (shown next to the channel kinds). */
export function notifyCapabilities() {
	return { smtp: !!env.SMTP_URL?.trim(), telegram: !!env.TELEGRAM_BOT_TOKEN?.trim() };
}
