import type { ServerWebSocket } from 'bun';
import { encode, type MessageType, type Payload } from '../../src/lib/protocol';
import type { TunnelTicket } from '../../src/lib/server/core/tickets';

export type AgentData = {
	kind: 'agent';
	ip: string;
	nonce: string;
	authed: boolean;
	deviceId?: string;
	schoolId?: string;
	heartbeatSec: number;
	lastFrameAt: number;
	authTimer?: ReturnType<typeof setTimeout>;
};

export type TunnelData = {
	kind: 'tunnel';
	ticket: TunnelTicket;
	ready: boolean;
	/** Browser -> agent bytes received before the agent reported tunnel.ready. */
	pending: Uint8Array[];
};

export type SocketData = AgentData | TunnelData;
export type AgentSocket = ServerWebSocket<AgentData>;
export type TunnelSocket = ServerWebSocket<TunnelData>;

/** Authenticated agent connections by device id (one per device). */
export const agents = new Map<string, AgentSocket>();

/** Browser tunnel sockets by session id. */
export const tunnels = new Map<string, TunnelSocket>();

export function sendTo<T extends MessageType>(ws: AgentSocket, type: T, payload: Payload<T>) {
	ws.send(encode(type, payload));
}

export function sendToDevice<T extends MessageType>(
	deviceId: string,
	type: T,
	payload: Payload<T>
): boolean {
	const ws = agents.get(deviceId);
	if (!ws) return false;
	sendTo(ws, type, payload);
	return true;
}
