// Gateway: owns every agent WebSocket, relays remote-desktop tunnels and runs the
// background loops (ingest flush, presence, command expiry, alert engine).
import { ne } from 'drizzle-orm';
import { CONTROL_CHANNEL, type ControlMessage } from '../../src/lib/server/core/bus';
import { buildAgentConfigs } from '../../src/lib/server/core/agent-config';
import { verifyTicket } from '../../src/lib/server/core/tickets';
import { device } from '../../src/lib/server/db/schema/fleet';
import { CLOSE, onAgentClose, onAgentMessage, onAgentOpen } from './agent';
import { runAlertEngine } from './alerts';
import { db, secrets, sql } from './ctx';
import { expireCommands, onCancel, onNewCommand } from './dispatch';
import { env } from './env';
import { ensureTimescale, flush, pruneMetrics } from './ingest';
import { log } from './log';
import { agents, sendTo, tunnels, type SocketData } from './registry';
import { thumbFrame } from './thumbs';
import { onTunnelClose, onTunnelMessage, onTunnelOpen } from './tunnel';

await ensureTimescale();
// Single gateway instance owns presence: anything marked online from a previous run is stale.
await db.update(device).set({ status: 'offline' }).where(ne(device.status, 'offline'));

const server = Bun.serve<SocketData>({
	hostname: env.HOST,
	port: env.PORT,
	fetch(req, server) {
		const url = new URL(req.url);
		const ip =
			(env.TRUST_PROXY &&
				(req.headers.get('cf-connecting-ip') ||
					req.headers.get('x-forwarded-for')?.split(',')[0]?.trim())) ||
			server.requestIP(req)?.address ||
			'unknown';

		if (url.pathname === '/health') {
			return Response.json({ ok: true, agents: agents.size });
		}

		if (url.pathname === '/internal/thumb') {
			return internalThumb(req, url);
		}

		if (url.pathname === '/agent') {
			const ok = server.upgrade(req, {
				data: {
					kind: 'agent',
					ip,
					nonce: '',
					authed: false,
					heartbeatSec: 30,
					lastFrameAt: Date.now()
				}
			});
			return ok ? undefined : new Response('websocket upgrade required', { status: 426 });
		}

		if (url.pathname === '/tunnel') {
			const ticket = verifyTicket(url.searchParams.get('ticket') ?? '', secrets.tunnelSecret);
			if (!ticket) return new Response('invalid or expired ticket', { status: 401 });
			// noVNC may request the "binary" subprotocol.
			const wantsBinary = req.headers.get('sec-websocket-protocol')?.includes('binary');
			const ok = server.upgrade(req, {
				data: { kind: 'tunnel', ticket, ready: false, pending: [] },
				headers: wantsBinary ? { 'Sec-WebSocket-Protocol': 'binary' } : undefined
			});
			return ok ? undefined : new Response('websocket upgrade required', { status: 426 });
		}

		return new Response('not found', { status: 404 });
	},
	websocket: {
		maxPayloadLength: 16 * 1024 * 1024,
		idleTimeout: 0, // presence sweeper handles liveness
		perMessageDeflate: false,
		open(ws) {
			if (ws.data.kind === 'agent') onAgentOpen(ws as never);
			else onTunnelOpen(ws as never);
		},
		message(ws, message) {
			// A single handler error must never take down the process (it would drop the whole fleet).
			if (ws.data.kind === 'agent') {
				onAgentMessage(ws as never, message).catch((err) =>
					log.error('agent message failed', { err: String(err) })
				);
			} else onTunnelMessage(ws as never, message);
		},
		close(ws, code, reason) {
			if (ws.data.kind === 'agent') {
				onAgentClose(ws as never, code, reason).catch((err) =>
					log.error('agent close failed', { err: String(err) })
				);
			} else {
				Promise.resolve(onTunnelClose(ws as never, reason)).catch((err) =>
					log.error('tunnel close failed', { err: String(err) })
				);
			}
		}
	}
});

// web -> gateway control messages
await sql.listen(CONTROL_CHANNEL, (raw) => {
	let msg: ControlMessage;
	try {
		msg = JSON.parse(raw);
	} catch {
		return;
	}
	void handleControl(msg).catch((err) => log.error('control failed', { err: String(err), msg }));
});

async function handleControl(msg: ControlMessage) {
	switch (msg.type) {
		case 'command':
			return onNewCommand(msg.commandId);
		case 'cancel':
			return onCancel(msg.commandId, msg.deviceId);
		case 'disconnect':
			return agents.get(msg.deviceId)?.close(CLOSE.revoked, 'revoked');
		case 'config': {
			const ids = (msg.deviceIds ?? [...agents.keys()]).filter((id) => agents.has(id));
			const configs = await buildAgentConfigs(db, ids, secrets.signer.publicKeyBase64);
			for (const [id, config] of configs) {
				const ws = agents.get(id);
				if (!ws) continue;
				ws.data.heartbeatSec = config.heartbeatSec;
				sendTo(ws, 'config.update', { config });
			}
		}
	}
}

// Background loops. Each guards against overlapping runs.
function every(ms: number, name: string, fn: () => Promise<unknown>) {
	let running = false;
	return setInterval(async () => {
		if (running) return;
		running = true;
		try {
			await fn();
		} catch (err) {
			log.error(`${name} failed`, { err: String(err) });
		} finally {
			running = false;
		}
	}, ms);
}

const timers = [
	every(5_000, 'ingest', flush),
	every(15_000, 'presence', async () => {
		const now = Date.now();
		for (const ws of agents.values()) {
			if (now - ws.data.lastFrameAt > ws.data.heartbeatSec * 3 * 1000) {
				ws.close(CLOSE.stale, 'no heartbeat');
			}
		}
	}),
	// Cloudflare drops WebSockets idle for ~100s; a view-only VNC session on a static screen can be.
	every(30_000, 'tunnel-ping', async () => {
		for (const ws of tunnels.values()) ws.ping();
	}),
	every(30_000, 'expiry', expireCommands),
	every(30_000, 'alerts', runAlertEngine),
	every(3_600_000, 'prune', pruneMetrics)
];

log.info('gateway listening', { url: `http://${server.hostname}:${server.port}` });

async function shutdown() {
	log.info('shutting down');
	timers.forEach(clearInterval);
	for (const ws of agents.values()) ws.close(1012, 'gateway restarting');
	await flush();
	server.stop();
	await sql.end({ timeout: 5 });
	process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

/**
 * One screen preview for one board. Only the web app calls this (internal token); it enforces
 * the user's permissions. 204 = no frame yet, the tile keeps its current picture and asks again.
 */
async function internalThumb(req: Request, url: URL) {
	const token = env.INTERNAL_TOKEN;
	if (!token || req.headers.get('authorization') !== `Bearer ${token}`) {
		return new Response('forbidden', { status: 403 });
	}
	const deviceId = url.searchParams.get('device') ?? '';
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) {
		return new Response('bad device', { status: 400 });
	}
	const width = clampInt(url.searchParams.get('w'), 480, 160, 1920);
	const quality = clampInt(url.searchParams.get('q'), 60, 30, 90);
	const maxAgeMs = clampInt(url.searchParams.get('maxAge'), 1000, 0, 120_000);
	const frame = await thumbFrame(deviceId, { width, quality, maxAgeMs });
	if (!frame) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	return new Response(frame.body, {
		headers: {
			'content-type': frame.mime,
			'content-length': String(frame.body.length),
			'cache-control': 'no-store',
			etag: `"${frame.at.toString(36)}-${frame.body.length.toString(36)}"`,
			'x-captured-at': new Date(frame.at).toISOString()
		}
	});
}

function clampInt(raw: string | null, fallback: number, lo: number, hi: number) {
	if (raw === null || raw === '') return fallback;
	const n = Number(raw);
	const v = Number.isFinite(n) ? n : fallback;
	return Math.min(hi, Math.max(lo, Math.round(v)));
}
