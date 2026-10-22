// Short-lived HMAC tickets that let a browser open a remote-desktop or terminal tunnel on the gateway.
import { createHmac } from 'node:crypto';
import { hmacEqual } from './crypto';

export type TunnelDepth = 8 | 16 | 24 | 32;

export type TunnelTicket = {
	sessionId: string;
	deviceId: string;
	userId: string;
	viewOnly: boolean;
	/** Tunnel kind; absent means `vnc`. */
	kind?: 'vnc' | 'pty';
	/** Initial terminal size, `pty` only. */
	cols?: number;
	rows?: number;
	/** Framebuffer downscale for `vnc` (e.g. "1280x720"); absent = native. */
	scale?: string;
	/** Colour depth for `vnc` (8, 16, 24, 32); absent = the board's default. */
	depth?: TunnelDepth;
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
