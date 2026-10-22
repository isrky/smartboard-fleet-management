// Tunnel relay: browser (noVNC or xterm.js) <-> gateway <-> agent (local VNC server or root shell).
// Bytes are passed through unread; see protocol/PROTOCOL.md for the terminal's in-band framing.
import { eq } from 'drizzle-orm';
import { encodeTunnelFrame, type Payload } from '../../src/lib/protocol';
import { remoteSession } from '../../src/lib/server/db/schema/fleet';
import { db, publish } from './ctx';
import { log } from './log';
import { agents, sendTo, tunnels, type TunnelSocket } from './registry';

const MAX_PENDING_BYTES = 1 << 20;

export function onTunnelOpen(ws: TunnelSocket) {
	const { sessionId, deviceId, viewOnly, kind = 'vnc', cols, rows, scale, depth } = ws.data.ticket;
	const agent = agents.get(deviceId);
	if (!agent) {
		ws.close(4404, 'device offline');
		return;
	}
	if (tunnels.has(sessionId)) {
		ws.close(4409, 'session already in use');
		return;
	}
	tunnels.set(sessionId, ws);
	sendTo(agent, 'tunnel.open', { sessionId, kind, viewOnly, cols, rows, scale, depth });
	log.info('tunnel opening', { sessionId, deviceId, kind });
}

export function onTunnelMessage(ws: TunnelSocket, data: string | Buffer) {
	const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
	if (!ws.data.ready) {
		const size = ws.data.pending.reduce((n, b) => n + b.length, 0);
		if (size + bytes.length > MAX_PENDING_BYTES) return ws.close(1009, 'too much early data');
		ws.data.pending.push(bytes);
		return;
	}
	agents.get(ws.data.ticket.deviceId)?.send(encodeTunnelFrame(ws.data.ticket.sessionId, bytes));
}

export async function onTunnelClose(ws: TunnelSocket, reason: string) {
	const { sessionId, deviceId } = ws.data.ticket;
	if (tunnels.get(sessionId) !== ws) return;
	tunnels.delete(sessionId);
	const agent = agents.get(deviceId);
	if (agent) sendTo(agent, 'tunnel.close', { sessionId, reason: reason || 'browser_closed' });
	await db
		.update(remoteSession)
		.set({ endedAt: new Date(), endReason: reason || 'browser_closed' })
		.where(eq(remoteSession.id, sessionId));
	publish({ type: 'tunnel.closed', sessionId, reason: reason || 'browser_closed' });
	log.info('tunnel closed', { sessionId, deviceId, reason });
}

/** The agent ended a session (VNC server stopped, shell exited, …): close the browser side. */
export function onAgentTunnelClose(deviceId: string, p: Payload<'tunnel.close'>) {
	const ws = tunnels.get(p.sessionId);
	if (!ws || ws.data.ticket.deviceId !== deviceId) return;
	// onTunnelClose records the reason when the socket's close event fires.
	ws.close(1000, p.reason.slice(0, 100));
}

export function onTunnelReady(deviceId: string, p: Payload<'tunnel.ready'>) {
	const ws = tunnels.get(p.sessionId);
	if (!ws || ws.data.ticket.deviceId !== deviceId) return;
	if (!p.ok) {
		ws.close(4500, (p.error ?? 'agent refused').slice(0, 100));
		return;
	}
	ws.data.ready = true;
	const agent = agents.get(deviceId);
	for (const chunk of ws.data.pending) agent?.send(encodeTunnelFrame(p.sessionId, chunk));
	ws.data.pending = [];
}
