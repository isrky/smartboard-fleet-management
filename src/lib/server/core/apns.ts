// Apple Push Notification service over HTTP/2 with a token signing key (.p8). Free of app imports, so
// the gateway (alerts) and the mobile API (test notification) share it.
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';

export type ApnsConfig = { key: KeyObject; keyId: string; teamId: string };

export type ApnsMessage = {
	token: string;
	topic: string;
	sandbox: boolean;
	payload: Record<string, unknown>;
	/** A later message with the same id replaces the earlier one on the device. */
	collapseId?: string;
};

export type ApnsResult = { ok: true } | { ok: false; status: number; reason: string };

const HOSTS = {
	production: 'https://api.push.apple.com',
	sandbox: 'https://api.sandbox.push.apple.com'
};
/** Apple refuses tokens older than an hour and new ones made more often than every 20 minutes. */
const JWT_MS = 45 * 60_000;
const TIMEOUT_MS = 10_000;

/** null when push is not set up. Throws when it is set up wrongly. */
export function apnsConfig(vars: Record<string, string | undefined>): ApnsConfig | null {
	const raw = vars.APNS_KEY?.trim();
	const keyId = vars.APNS_KEY_ID?.trim();
	const teamId = vars.APNS_TEAM_ID?.trim();
	if (!raw && !keyId) return null;
	if (!raw || !keyId || !teamId)
		throw new Error('APNS_KEY, APNS_KEY_ID and APNS_TEAM_ID must be set together');
	// The .p8 file as it is, on one line with \n, or as base64 (fits an .env file).
	const pem = raw.includes('BEGIN')
		? raw.replaceAll('\\n', '\n')
		: Buffer.from(raw, 'base64').toString('utf8');
	return { key: createPrivateKey(pem), keyId, teamId };
}

/** As `apnsConfig`, but wrong settings only switch push off: alerts must still reach other channels. */
export function apnsConfigOrOff(
	vars: Record<string, string | undefined>,
	report: (problem: string) => void
): ApnsConfig | null {
	try {
		return apnsConfig(vars);
	} catch (err) {
		report(err instanceof Error ? err.message : String(err));
		return null;
	}
}

export function apnsJwt(config: ApnsConfig, now = Date.now()): string {
	const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
	const head = part({ alg: 'ES256', kid: config.keyId });
	const body = part({ iss: config.teamId, iat: Math.floor(now / 1000) });
	const signature = sign('sha256', Buffer.from(`${head}.${body}`), {
		key: config.key,
		dsaEncoding: 'ieee-p1363'
	}).toString('base64url');
	return `${head}.${body}.${signature}`;
}

export function apnsClient(config: ApnsConfig, hosts = HOSTS) {
	const sessions = new Map<string, ClientHttp2Session>();
	let jwt = { value: '', at: 0 };

	function authorization() {
		if (Date.now() - jwt.at > JWT_MS) jwt = { value: apnsJwt(config), at: Date.now() };
		return `bearer ${jwt.value}`;
	}

	function session(origin: string) {
		const open = sessions.get(origin);
		if (open && !open.closed && !open.destroyed) return open;
		const s = connect(origin);
		const drop = () => {
			if (sessions.get(origin) === s) sessions.delete(origin);
		};
		// Without a listener a broken connection would end the process; requests report it themselves.
		s.on('error', drop);
		s.on('close', drop);
		s.on('goaway', drop);
		// An idle connection must not keep a process alive that wants to stop.
		s.unref?.();
		sessions.set(origin, s);
		return s;
	}

	function send(m: ApnsMessage): Promise<ApnsResult> {
		return new Promise((resolve) => {
			const failed = (reason: string) => resolve({ ok: false, status: 0, reason });
			try {
				const req = session(m.sandbox ? hosts.sandbox : hosts.production).request({
					':method': 'POST',
					':path': `/3/device/${m.token}`,
					authorization: authorization(),
					'apns-topic': m.topic,
					'apns-push-type': 'alert',
					'apns-priority': '10',
					// An alert nobody could be shown for four hours is no news any more.
					'apns-expiration': String(Math.floor(Date.now() / 1000) + 4 * 3600),
					...(m.collapseId ? { 'apns-collapse-id': m.collapseId } : {})
				});
				let status = 0;
				let text = '';
				req.setEncoding('utf8');
				req.setTimeout(TIMEOUT_MS, () => {
					req.close();
					failed('timeout');
				});
				req.on('response', (h) => (status = Number(h[':status'])));
				req.on('data', (chunk: string) => (text += chunk));
				req.on('error', (err: Error) => failed(err.message));
				req.on('end', () => {
					if (status === 200) return resolve({ ok: true });
					let reason = `HTTP ${status}`;
					try {
						reason = (JSON.parse(text) as { reason?: string }).reason ?? reason;
					} catch {
						// keep the status
					}
					// A refused token would otherwise be reused until it expires.
					if (reason === 'ExpiredProviderToken') jwt.at = 0;
					resolve({ ok: false, status, reason });
				});
				req.end(JSON.stringify(m.payload));
			} catch (err) {
				failed(String(err));
			}
		});
	}

	return {
		send,
		close() {
			for (const s of sessions.values()) s.close();
			sessions.clear();
		}
	};
}

export type ApnsClient = ReturnType<typeof apnsClient>;
