// Command delivery: push queued commands to connected agents, re-send on reconnect, expire stale ones.
import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm';
import type { CommandKind } from '../../src/lib/protocol';
import { command, device } from '../../src/lib/server/db/schema/fleet';
import { db, publish } from './ctx';
import { log } from './log';
import { agents, sendTo } from './registry';

type CommandRow = typeof command.$inferSelect;

function deliver(row: CommandRow): boolean {
	const ws = agents.get(row.deviceId);
	if (!ws) return false;
	sendTo(ws, 'cmd', {
		commandId: row.id,
		kind: row.kind as CommandKind,
		args: row.args,
		deadline: row.deadline.getTime()
	});
	return true;
}

async function markSent(ids: string[]) {
	if (!ids.length) return;
	const rows = await db
		.update(command)
		.set({ status: 'sent', sentAt: new Date() })
		.where(and(inArray(command.id, ids), eq(command.status, 'queued')))
		.returning({ id: command.id, deviceId: command.deviceId, jobId: command.jobId });
	await announce(rows, 'sent');
}

async function announce(
	rows: { id: string; deviceId: string; jobId: string | null }[],
	status: 'sent' | 'expired'
) {
	if (!rows.length) return;
	const schools = new Map(
		(
			await db
				.select({ id: device.id, schoolId: device.schoolId })
				.from(device)
				.where(inArray(device.id, [...new Set(rows.map((r) => r.deviceId))]))
		).map((d) => [d.id, d.schoolId])
	);
	for (const r of rows) {
		publish({
			type: 'command.update',
			commandId: r.id,
			deviceId: r.deviceId,
			schoolId: schools.get(r.deviceId) ?? '',
			jobId: r.jobId,
			status,
			progress: null
		});
	}
}

/** On (re)connect: deliver everything still pending and not expired, oldest first. */
export async function sendPending(deviceId: string) {
	const rows = await db
		.select()
		.from(command)
		.where(
			and(
				eq(command.deviceId, deviceId),
				inArray(command.status, ['queued', 'sent']),
				gt(command.deadline, new Date())
			)
		)
		.orderBy(asc(command.createdAt));
	const sent = rows.filter(deliver).map((r) => r.id);
	await markSent(sent);
	if (rows.length) log.info('delivered pending commands', { deviceId, count: rows.length });
}

/** Web app created a command (via NOTIFY). */
export async function onNewCommand(commandId: string) {
	const [row] = await db.select().from(command).where(eq(command.id, commandId));
	if (!row || row.status !== 'queued' || row.deadline < new Date()) return;
	if (!agents.get(row.deviceId)) return; // offline: stays queued until the agent reconnects
	// Claim queued -> sent first so a concurrent cancel/expire wins cleanly. Sending before
	// the claim would execute a command the user just cancelled.
	const [claimed] = await db
		.update(command)
		.set({ status: 'sent', sentAt: new Date() })
		.where(and(eq(command.id, row.id), eq(command.status, 'queued')))
		.returning({ id: command.id, deviceId: command.deviceId, jobId: command.jobId });
	if (!claimed) return; // cancelled/expired between the read and the claim
	const ws = agents.get(claimed.deviceId);
	if (!ws) return; // sent, but the agent dropped; sendPending re-delivers on reconnect
	sendTo(ws, 'cmd', {
		commandId: row.id,
		kind: row.kind as CommandKind,
		args: row.args,
		deadline: row.deadline.getTime()
	});
	await announce([claimed], 'sent');
}

export function onCancel(commandId: string, deviceId: string) {
	const ws = agents.get(deviceId);
	if (ws) sendTo(ws, 'cmd.cancel', { commandId });
}

export async function expireCommands() {
	const rows = await db
		.update(command)
		.set({ status: 'expired', finishedAt: new Date() })
		.where(and(inArray(command.status, ['queued', 'sent']), lt(command.deadline, new Date())))
		.returning({ id: command.id, deviceId: command.deviceId, jobId: command.jobId });
	await announce(rows, 'expired');
}
