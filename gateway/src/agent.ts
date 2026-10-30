// Agent WebSocket lifecycle: challenge–response auth, then message handling.
import { and, eq, inArray, isNull, sql as dsql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import {
	authMessage,
	decode,
	decodeTunnelFrame,
	ProtocolError,
	type EtaRegistration,
	type Message,
	type Payload
} from '../../src/lib/protocol';
import { buildAgentConfigs } from '../../src/lib/server/core/agent-config';
import { verifyEd25519 } from '../../src/lib/server/core/crypto';
import { applyEtaRoom } from '../../src/lib/server/core/eta';
import {
	auditLog,
	command,
	device,
	deviceEvent,
	devicePackage,
	deviceUpgradable,
	type CommandStatus
} from '../../src/lib/server/db/schema/fleet';
import { db, publish, secrets } from './ctx';
import { sendPending } from './dispatch';
import { queueMetric, touch } from './ingest';
import { log } from './log';
import { agents, sendTo, tunnels, type AgentSocket } from './registry';
import { forgetThumbs, isThumbCommand, settleThumb } from './thumbs';
import { onAgentTunnelClose, onTunnelReady } from './tunnel';

const AUTH_TIMEOUT_MS = 10_000;

/** Strict UUID check: a loose pattern would let a non-uuid reach a uuid column (Postgres 22P02). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CLOSE = {
	authTimeout: 4000,
	authFailed: 4001,
	replaced: 4002,
	protocol: 4003,
	revoked: 4004,
	stale: 4005
} as const;

export function onAgentOpen(ws: AgentSocket) {
	ws.data.nonce = randomBytes(32).toString('base64');
	sendTo(ws, 'challenge', { nonce: ws.data.nonce });
	ws.data.authTimer = setTimeout(() => {
		if (!ws.data.authed) ws.close(CLOSE.authTimeout, 'auth timeout');
	}, AUTH_TIMEOUT_MS);
}

export async function onAgentMessage(ws: AgentSocket, raw: string | Buffer) {
	ws.data.lastFrameAt = Date.now();

	if (typeof raw !== 'string') {
		if (!ws.data.authed) return ws.close(CLOSE.protocol, 'binary before auth');
		return forwardTunnelData(ws.data.deviceId!, raw);
	}

	let msg: Message;
	try {
		msg = decode(raw);
	} catch (err) {
		if (err instanceof ProtocolError) {
			log.warn('protocol error', { deviceId: ws.data.deviceId, err: err.message });
			sendTo(ws, 'error', { code: 'protocol', message: err.message });
			if (!ws.data.authed) ws.close(CLOSE.protocol, 'protocol error');
			return;
		}
		throw err;
	}

	if (!ws.data.authed) {
		if (msg.type !== 'auth') return ws.close(CLOSE.protocol, 'expected auth');
		try {
			return await authenticate(ws, msg.payload as Payload<'auth'>);
		} catch (err) {
			// Never let an auth-time error (e.g. a DB cast failure) escape: it would be an
			// unhandled rejection and take the whole gateway down.
			log.error('authentication failed', { ip: ws.data.ip, err: String(err) });
			ws.close(CLOSE.authFailed, 'auth error');
			return;
		}
	}

	const deviceId = ws.data.deviceId!;
	touch(deviceId);
	try {
		await handle(ws, deviceId, msg);
	} catch (err) {
		log.error('handler failed', { deviceId, type: msg.type, err: String(err) });
	}
}

export async function onAgentClose(ws: AgentSocket, code: number, reason: string) {
	clearTimeout(ws.data.authTimer);
	const { deviceId, schoolId } = ws.data;
	if (!deviceId || agents.get(deviceId) !== ws) return; // unauthenticated or replaced
	agents.delete(deviceId);
	forgetThumbs(deviceId);
	log.info('agent disconnected', { deviceId, code, reason });
	await db
		.update(device)
		.set({ status: 'offline', lastSeenAt: new Date(ws.data.lastFrameAt) })
		.where(eq(device.id, deviceId));
	publish({ type: 'device.status', deviceId, schoolId: schoolId!, status: 'offline' });
	// Tunnels through this agent are dead.
	for (const [sessionId, t] of tunnels) {
		if (t.data.ticket.deviceId === deviceId) {
			t.close(1011, 'device disconnected');
			tunnels.delete(sessionId);
		}
	}
}

async function authenticate(ws: AgentSocket, p: Payload<'auth'>) {
	const fail = (why: string) => {
		log.warn('agent auth failed', { deviceId: p.deviceId, ip: ws.data.ip, why });
		sendTo(ws, 'error', { code: 'auth_failed', message: 'authentication failed' });
		ws.close(CLOSE.authFailed, 'auth failed');
	};
	if (!UUID.test(p.deviceId)) return fail('bad device id');
	const [dev] = await db
		.select({ id: device.id, schoolId: device.schoolId, publicKey: device.publicKey })
		.from(device)
		.where(and(eq(device.id, p.deviceId), isNull(device.revokedAt)));
	if (!dev?.publicKey) return fail('unknown or revoked device');
	if (!verifyEd25519(dev.publicKey, authMessage(ws.data.nonce, dev.id), p.signature)) {
		return fail('bad signature');
	}

	clearTimeout(ws.data.authTimer);
	ws.data.authed = true;
	ws.data.deviceId = dev.id;
	ws.data.schoolId = dev.schoolId;

	const previous = agents.get(dev.id);
	agents.set(dev.id, ws);
	if (previous && previous !== ws) previous.close(CLOSE.replaced, 'replaced by new connection');

	const config = (await buildAgentConfigs(db, [dev.id], secrets.signer.publicKeyBase64)).get(
		dev.id
	)!;
	// If the socket was replaced or dropped while we built the config, stop: writing 'online'
	// now would leave a ghost online board with no live connection.
	if (agents.get(dev.id) !== ws) return;
	ws.data.heartbeatSec = config.heartbeatSec;
	sendTo(ws, 'welcome', { serverTime: Date.now(), config });

	await db
		.update(device)
		.set({ status: 'online', lastSeenAt: new Date(), lastIp: ws.data.ip })
		.where(eq(device.id, dev.id));
	publish({ type: 'device.status', deviceId: dev.id, schoolId: dev.schoolId, status: 'online' });
	log.info('agent connected', { deviceId: dev.id, ip: ws.data.ip });

	await sendPending(dev.id);
}

async function handle(ws: AgentSocket, deviceId: string, msg: Message) {
	const schoolId = ws.data.schoolId!;
	switch (msg.type) {
		case 'heartbeat':
			return;

		case 'hello': {
			const p = msg.payload as Payload<'hello'>;
			await db
				.update(device)
				.set({
					agentVersion: p.agentVersion,
					hostname: p.hostname,
					osPrettyName: p.osPrettyName,
					etapVersion: p.etapVersion,
					kernel: p.kernel,
					displayServer: p.displayServer,
					capabilities: p.capabilities,
					bootTime: new Date(p.bootTime)
				})
				.where(eq(device.id, deviceId));
			return;
		}

		case 'telemetry': {
			const p = msg.payload as Payload<'telemetry'>;
			const memPct = pct(p.memUsedMb, p.memTotalMb);
			const diskPct = pct(p.diskUsedGb, p.diskTotalGb);
			queueMetric({
				deviceId,
				ts: new Date(msg.ts),
				cpuPct: p.cpuPct,
				memPct,
				diskPct,
				tempC: p.tempC,
				load1: p.load1
			});
			await db
				.update(device)
				.set(p.displayServer ? { telemetry: p, displayServer: p.displayServer } : { telemetry: p })
				.where(eq(device.id, deviceId));
			publish({
				type: 'device.telemetry',
				deviceId,
				schoolId,
				cpuPct: p.cpuPct,
				memPct,
				diskPct,
				tempC: p.tempC,
				activeUser: p.activeUser
			});
			return;
		}

		case 'inventory':
			return saveInventory(deviceId, schoolId, msg.payload as Payload<'inventory'>);

		case 'event': {
			const p = msg.payload as Payload<'event'>;
			await db
				.insert(deviceEvent)
				.values({ deviceId, ts: new Date(msg.ts), kind: p.kind, message: p.message, data: p.data });
			publish({ type: 'device.event', deviceId, schoolId, kind: p.kind, message: p.message });
			return;
		}

		case 'cmd.ack': {
			const p = msg.payload as Payload<'cmd.ack'>;
			// Live previews are ephemeral: no command row exists for them.
			if (isThumbCommand(p.commandId)) return;
			return updateCommand(deviceId, schoolId, p.commandId, ['queued', 'sent'], {
				status: 'acked',
				ackedAt: new Date()
			});
		}

		case 'cmd.progress': {
			const p = msg.payload as Payload<'cmd.progress'>;
			if (isThumbCommand(p.commandId)) return;
			return updateCommand(deviceId, schoolId, p.commandId, ['queued', 'sent', 'acked'], {
				status: 'acked',
				progress: Math.round(p.pct),
				progressMessage: p.message
			});
		}

		case 'cmd.result': {
			const p = msg.payload as Payload<'cmd.result'>;
			if (settleThumb(p.commandId, p.data ?? null)) return;
			return updateCommand(
				deviceId,
				schoolId,
				p.commandId,
				['queued', 'sent', 'acked', 'cancelled'],
				{
					status: p.ok ? 'succeeded' : p.error === 'expired' ? 'expired' : 'failed',
					progress: 100,
					finishedAt: new Date(),
					result: { exitCode: p.exitCode, output: p.output, error: p.error, data: p.data }
				}
			);
		}

		case 'tunnel.ready':
			return onTunnelReady(deviceId, msg.payload as Payload<'tunnel.ready'>);

		case 'tunnel.close':
			return onAgentTunnelClose(deviceId, msg.payload as Payload<'tunnel.close'>);

		default:
			log.warn('unexpected message from agent', { deviceId, type: msg.type });
	}
}

async function updateCommand(
	deviceId: string,
	schoolId: string,
	commandId: string,
	from: CommandStatus[],
	set: Partial<typeof command.$inferInsert>
) {
	if (!UUID.test(commandId)) return;
	const [row] = await db
		.update(command)
		.set(set)
		.where(
			and(eq(command.id, commandId), eq(command.deviceId, deviceId), inArray(command.status, from))
		)
		.returning({
			id: command.id,
			jobId: command.jobId,
			status: command.status,
			progress: command.progress
		});
	if (row) {
		publish({
			type: 'command.update',
			commandId,
			deviceId,
			schoolId,
			jobId: row.jobId,
			status: row.status,
			progress: row.progress
		});
	}
}

async function saveInventory(deviceId: string, schoolId: string, p: Payload<'inventory'>) {
	await db.transaction(async (tx) => {
		await tx
			.update(device)
			.set({
				hardware: p.hardware,
				// Agents report "unknown" when the board has no DMI serial; keep the enrolled one.
				serial:
					p.hardware.serial && p.hardware.serial !== 'unknown' ? p.hardware.serial : undefined,
				upgradableCount: p.upgradable.length,
				// Absent when the agent could not reach the registry: keep the last answer.
				etaRegistration: p.etaRegistration
			})
			.where(eq(device.id, deviceId));

		if (p.packages.full) {
			await tx.delete(devicePackage).where(eq(devicePackage.deviceId, deviceId));
		} else if (p.packages.removed.length) {
			await tx
				.delete(devicePackage)
				.where(
					and(eq(devicePackage.deviceId, deviceId), inArray(devicePackage.name, p.packages.removed))
				);
		}
		for (const chunk of chunks(p.packages.installed, 1000)) {
			await tx
				.insert(devicePackage)
				.values(chunk.map((x) => ({ deviceId, name: x.name, version: x.version })))
				.onConflictDoUpdate({
					target: [devicePackage.deviceId, devicePackage.name],
					set: { version: dsql`excluded.version` }
				});
		}

		await tx.delete(deviceUpgradable).where(eq(deviceUpgradable.deviceId, deviceId));
		for (const chunk of chunks(p.upgradable, 1000)) {
			await tx.insert(deviceUpgradable).values(chunk.map((x) => ({ deviceId, ...x })));
		}
	});
	publish({ type: 'device.inventory', deviceId, schoolId, upgradableCount: p.upgradable.length });
	if (p.etaRegistration?.registered) await autoAssignRoom(deviceId, p.etaRegistration);
}

/** Boards without a room take the classroom from their ETA Kayıt entry. */
async function autoAssignRoom(deviceId: string, reg: EtaRegistration) {
	try {
		const res = await applyEtaRoom(db, deviceId);
		if (!res) return;
		await db.insert(auditLog).values({
			action: 'device.move',
			targetType: 'device',
			targetId: deviceId,
			details: {
				from: null,
				to: res.roomId,
				source: 'eta_kayit',
				unitName: reg.unitName,
				roomCreated: res.created
			}
		});
		log.info('room assigned from ETA Kayıt', {
			deviceId,
			room: res.roomName,
			created: res.created
		});
	} catch (err) {
		log.warn('ETA Kayıt room assignment failed', { deviceId, err: String(err) });
	}
}

function forwardTunnelData(deviceId: string, frame: Buffer) {
	try {
		const { sessionId, data } = decodeTunnelFrame(frame);
		const t = tunnels.get(sessionId);
		// Only the agent that owns the session may write to it.
		if (!t || t.data.ticket.deviceId !== deviceId) return;
		t.send(data);
	} catch (err) {
		log.warn('bad tunnel frame from agent', { err: String(err) });
	}
}

function pct(used: number, total: number) {
	return total > 0 ? Math.round((used / total) * 1000) / 10 : 0;
}

function* chunks<T>(xs: T[], n: number) {
	for (let i = 0; i < xs.length; i += n) yield xs.slice(i, i + n);
}
