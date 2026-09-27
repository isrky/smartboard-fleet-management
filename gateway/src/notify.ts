// Outbound alert notifications: email (SMTP), Telegram bot, generic webhook.
import { inArray } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import { notificationChannel } from '../../src/lib/server/db/schema/fleet';
import { db } from './ctx';
import { env } from './env';
import { log } from './log';

export type Notice = {
	state: 'opened' | 'resolved';
	severity: string;
	title: string;
	message: string;
	deviceName: string;
	schoolName: string;
	url: string;
};

const mailer = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;

export async function notify(channelIds: string[], n: Notice) {
	if (!channelIds.length) return;
	const channels = await db
		.select()
		.from(notificationChannel)
		.where(inArray(notificationChannel.id, channelIds));
	const icon = n.state === 'resolved' ? '✅' : n.severity === 'critical' ? '🔴' : '🟠';
	const subject = `${icon} [${n.schoolName}] ${n.deviceName}: ${n.title}`;
	const text = `${n.message}\n\n${n.url}`;

	await Promise.allSettled(
		channels
			.filter((c) => c.enabled)
			.map(async (c) => {
				try {
					if (c.kind === 'email') {
						if (!mailer) throw new Error('SMTP_URL not configured');
						const to = (c.config.to as string[] | undefined) ?? [];
						await mailer.sendMail({ from: env.SMTP_FROM, to, subject, text });
					} else if (c.kind === 'telegram') {
						if (!env.TELEGRAM_BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN not configured');
						await post(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
							chat_id: c.config.chatId,
							text: `${subject}\n${text}`
						});
					} else {
						await post(String(c.config.url), { ...n, subject });
					}
				} catch (err) {
					log.warn('notification failed', { channel: c.id, kind: c.kind, err: String(err) });
				}
			})
	);
}

async function post(url: string, body: unknown) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000)
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
