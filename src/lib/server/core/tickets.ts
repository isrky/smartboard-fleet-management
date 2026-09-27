// Short-lived HMAC tickets that let a browser open a remote-desktop tunnel on the gateway.
import { createHmac } from 'node:crypto';
import { hmacEqual } from './crypto';

export type TunnelTicket = {
	sessionId: string;
	deviceId: string;
	userId: string;
	viewOnly: boolean;
	/** epoch ms */
	exp: number;
};

export function signTicket(t: TunnelTicket, secret: Uint8Array): string {
	const body = Buffer.from(JSON.stringify(t)).toString('base64url');
	const mac = createHmac('sha256', secret).update(body).digest('base64url');
	return `${body}.${mac}`;
}

export function verifyTicket(
	ticket: string,
	secret: Uint8Array,
	now = Date.now()
): TunnelTicket | null {
	const [body, mac] = ticket.split('.');
	if (!body || !mac) return null;
	const expected = createHmac('sha256', secret).update(body).digest('base64url');
	if (!hmacEqual(mac, expected)) return null;
	try {
		const t = JSON.parse(Buffer.from(body, 'base64url').toString()) as TunnelTicket;
		return t.exp > now ? t : null;
	} catch {
		return null;
	}
}
