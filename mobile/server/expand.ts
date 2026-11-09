// Extended mobile API: everything the native apps need beyond the read-only first pass.
// This file deliberately avoids SvelteKit-only modules ($lib aliases, $env, form actions) and
// talks to the same database/RBAC/audit helpers as the console.
import {
	and,
	asc,
	count,
	desc,
	eq,
	gt,
	gte,
	ilike,
	inArray,
	isNull,
	ne,
	or,
	sql as dsql,
	type AnyColumn
} from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import { commandArgs, commandKinds, powerSchedule, type CommandKind } from '../../src/lib/protocol';
import { renderInstallScript } from '../../src/lib/server/admin/install-script';
import { applyEtaRoom } from '../../src/lib/server/core/eta';
import { enrollCode, normalizeEnrollToken, sha256Hex } from '../../src/lib/server/core/crypto';
import { getAgentSettings, setAgentSettings } from '../../src/lib/server/core/settings';
import { nextRun } from '../../src/lib/server/automation/schedule';
import { createCommands, privilegedKinds } from './commands';
import {
	audit,
	can,
	clientIp,
	control,
	db,
	HttpError,
	publishEvent,
	schema,
	secrets,
	type Scope
} from './context';
import { env } from './env';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ROLES = ['viewer', 'technician', 'school_admin', 'superadmin'] as const;
type Role = (typeof ROLES)[number];

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8' }
	});
}

function uuid(value: unknown): string | null {
	return typeof value === 'string' && UUID.test(value) ? value : null;
}

async function body(req: Request): Promise<Record<string, unknown>> {
	const raw = (await req.json().catch(() => null)) as unknown;
	return raw && typeof raw === 'object' && !Array.isArray(raw)
		? (raw as Record<string, unknown>)
		: {};
}

function text(value: unknown, max = 4000): string {
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function bool(value: unknown): boolean {
	return value === true || value === 'true' || value === 'on';
}

function strArray(value: unknown, max = 200): string[] {
	return Array.isArray(value)
		? [...new Set(value.filter((v): v is string => typeof v === 'string' && UUID.test(v)))].slice(
				0,
				max
			)
		: [];
}

function schoolWhere(scope: Scope, column: AnyColumn) {
	if (scope.schoolIds === null) return undefined;
	if (scope.schoolIds.length === 0) return dsql`false`;
	return inArray(column, scope.schoolIds);
}

function fail(status: number, message: string): never {
	throw new HttpError(status, message);
}

async function scopedDevice(scope: Scope, deviceId: string) {
	if (!UUID.test(deviceId)) fail(404, 'Not found');
	const [row] = await db
		.select({
			id: schema.device.id,
			name: schema.device.name,
			schoolId: schema.device.schoolId,
			roomId: schema.device.roomId,
			status: schema.device.status,
			notes: schema.device.notes,
			revokedAt: schema.device.revokedAt,
			statusCapabilities: schema.device.capabilities
		})
		.from(schema.device)
		.where(and(eq(schema.device.id, deviceId), schoolWhere(scope, schema.device.schoolId)));
	if (!row) fail(404, 'Not found');
	return row;
}

async function ensureSchool(scope: Scope, schoolId: string) {
	const [row] = await db
		.select({ id: schema.school.id, code: schema.school.code })
		.from(schema.school)
		.where(and(eq(schema.school.id, schoolId), schoolWhere(scope, schema.school.id)));
	if (!row) fail(404, 'Not found');
	return row;
}

async function pushConfig(deviceIds?: string[]) {
	try {
		await control(
			deviceIds && deviceIds.length ? { type: 'config', deviceIds } : { type: 'config' }
		);
	} catch {
		// best effort
	}
}

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

async function deviceAction(scope: Scope, deviceId: string, req: Request) {
	const device = await scopedDevice(scope, deviceId);
	const input = await body(req);
	const action = text(input.action, 40);
	const ip = clientIp(req);

	if (action === 'rename') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		const name = text(input.name, 80);
		if (!name || name.length > 80) fail(400, 'invalid_name');
		await db.update(schema.device).set({ name }).where(eq(schema.device.id, device.id));
		await audit(
			scope,
			ip,
			'device.rename',
			{ type: 'device', id: device.id },
			{ from: device.name, to: name }
		);
		return { ok: true };
	}

	if (action === 'move') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		const raw = input.roomId;
		const roomId = raw === null || raw === '' ? null : uuid(raw);
		if (raw !== null && raw !== '' && !roomId) fail(400, 'invalid_room');
		if (roomId) {
			const [room] = await db
				.select({ id: schema.room.id })
				.from(schema.room)
				.where(and(eq(schema.room.id, roomId), eq(schema.room.schoolId, device.schoolId)));
			if (!room) fail(400, 'invalid_room');
		}
		await db.update(schema.device).set({ roomId }).where(eq(schema.device.id, device.id));
		await audit(
			scope,
			ip,
			'device.move',
			{ type: 'device', id: device.id },
			{ from: device.roomId, to: roomId }
		);
		return { ok: true };
	}

	if (action === 'groups') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		const ids = strArray(input.groupIds);
		const allowed = ids.length
			? await db
					.select({ id: schema.deviceGroup.id })
					.from(schema.deviceGroup)
					.where(
						and(
							inArray(schema.deviceGroup.id, ids),
							or(
								isNull(schema.deviceGroup.schoolId),
								eq(schema.deviceGroup.schoolId, device.schoolId)
							)
						)
					)
			: [];
		if (allowed.length !== ids.length) fail(400, 'invalid_group');
		await db.transaction(async (tx) => {
			await tx
				.delete(schema.deviceGroupMember)
				.where(eq(schema.deviceGroupMember.deviceId, device.id));
			if (allowed.length)
				await tx
					.insert(schema.deviceGroupMember)
					.values(allowed.map((g) => ({ groupId: g.id, deviceId: device.id })));
		});
		await pushConfig([device.id]);
		await audit(scope, ip, 'device.groups', { type: 'device', id: device.id }, { groupIds: ids });
		return { ok: true };
	}

	if (action === 'notes') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		const notes = text(input.notes, 4000);
		await db
			.update(schema.device)
			.set({ notes: notes || null })
			.where(eq(schema.device.id, device.id));
		await audit(scope, ip, 'device.notes', { type: 'device', id: device.id });
		return { ok: true };
	}

	if (action === 'applyEta') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		const result = await applyEtaRoom(db as never, device.id, { overwrite: true });
		if (!result) fail(400, 'eta_unavailable');
		await audit(
			scope,
			ip,
			'device.move',
			{ type: 'device', id: device.id },
			{
				from: device.roomId,
				to: result.roomId,
				source: 'eta_kayit',
				roomCreated: result.created
			}
		);
		return { ok: true, roomId: result.roomId };
	}

	if (action === 'revoke') {
		if (!can(scope, 'manage_school', device.schoolId)) fail(403, 'Forbidden');
		if (device.revokedAt) fail(409, 'already_revoked');
		if (text(input.confirm, 200) !== device.name) fail(400, 'confirm_mismatch');
		const cancelled = await db.transaction(async (tx) => {
			await tx
				.update(schema.device)
				.set({ publicKey: null, revokedAt: new Date(), status: 'offline' })
				.where(eq(schema.device.id, device.id));
			return tx
				.update(schema.command)
				.set({ status: 'cancelled', finishedAt: new Date() })
				.where(
					and(
						eq(schema.command.deviceId, device.id),
						inArray(schema.command.status, ['queued', 'sent', 'acked'])
					)
				)
				.returning({ id: schema.command.id, deviceId: schema.command.deviceId });
		});
		await Promise.all(
			cancelled.map((c) => control({ type: 'cancel', commandId: c.id, deviceId: c.deviceId }))
		);
		await audit(
			scope,
			ip,
			'device.revoke',
			{ type: 'device', id: device.id },
			{ cancelled: cancelled.length }
		);
		return { ok: true };
	}

	if (action === 'cancel') {
		if (!can(scope, 'command', device.schoolId)) fail(403, 'Forbidden');
		const commandId = uuid(input.commandId);
		if (!commandId) fail(400, 'invalid_command');
		const [row] = await db
			.update(schema.command)
			.set({ status: 'cancelled', finishedAt: new Date() })
			.where(
				and(
					eq(schema.command.id, commandId),
					eq(schema.command.deviceId, device.id),
					inArray(schema.command.status, ['queued', 'sent'])
				)
			)
			.returning({ id: schema.command.id, kind: schema.command.kind });
		if (!row) fail(409, 'not_cancellable');
		await control({ type: 'cancel', commandId: row.id, deviceId: device.id });
		await audit(
			scope,
			ip,
			'command.cancel',
			{ type: 'command', id: row.id },
			{ deviceId: device.id, kind: row.kind }
		);
		return { ok: true };
	}

	if (action === 'ack') {
		if (!can(scope, 'command', device.schoolId)) fail(403, 'Forbidden');
		const alertId = uuid(input.alertId);
		if (!alertId) fail(400, 'invalid_alert');
		const [row] = await db
			.update(schema.alert)
			.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
			.where(
				and(
					eq(schema.alert.id, alertId),
					eq(schema.alert.deviceId, device.id),
					eq(schema.alert.status, 'open')
				)
			)
			.returning({ id: schema.alert.id });
		if (!row) fail(409, 'not_open');
		await audit(
			scope,
			ip,
			'alert.acknowledge',
			{ type: 'alert', id: row.id },
			{ deviceId: device.id }
		);
		await publishEvent({
			type: 'alert',
			alertId: row.id,
			deviceId: device.id,
			schoolId: device.schoolId,
			status: 'acknowledged',
			severity: 'info'
		});
		return { ok: true };
	}

	fail(400, 'unknown_action');
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

async function jobAction(scope: Scope, jobId: string, req: Request, kind: 'retry' | 'cancel') {
	if (!UUID.test(jobId)) fail(404, 'Not found');
	const [job] = await db.select().from(schema.job).where(eq(schema.job.id, jobId));
	if (!job) fail(404, 'Not found');
	const visible = await db
		.select({ n: count() })
		.from(schema.command)
		.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
		.where(and(eq(schema.command.jobId, jobId), schoolWhere(scope, schema.device.schoolId)));
	if (!visible[0]?.n) fail(404, 'Not found');

	if (kind === 'retry') {
		if (!can(scope, 'command')) fail(403, 'Forbidden');
		const commandKind = job.kind as CommandKind;
		if (!commandKinds.includes(commandKind)) fail(400, 'kind');
		if (privilegedKinds.includes(commandKind) && !can(scope, 'manage_software'))
			fail(403, 'Forbidden');
		const failed = await db
			.selectDistinct({ id: schema.command.deviceId })
			.from(schema.command)
			.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
			.where(
				and(
					eq(schema.command.jobId, job.id),
					inArray(schema.command.status, ['failed', 'expired']),
					schoolWhere(scope, schema.device.schoolId)
				)
			);
		if (failed.length === 0) fail(400, 'nothing');
		const args =
			commandKind === 'run_script'
				? { scriptId: (job.args as Record<string, unknown>).scriptId }
				: commandKind === 'agent_update'
					? { version: (job.args as Record<string, unknown>).version }
					: (job.args as Record<string, unknown>);
		const result = await createCommands(scope, {
			kind: commandKind,
			args: args as Record<string, unknown>,
			target: { deviceIds: failed.map((f) => f.id) },
			name: job.name
		});
		await audit(
			scope,
			clientIp(req),
			'job.retry',
			{ type: 'job', id: job.id },
			{
				kind: commandKind,
				count: result.count
			}
		);
		return result;
	}

	if (!can(scope, 'command')) fail(403, 'Forbidden');
	const scopedDevices = scope.schoolIds
		? inArray(
				schema.command.deviceId,
				db
					.select({ id: schema.device.id })
					.from(schema.device)
					.where(schoolWhere(scope, schema.device.schoolId))
			)
		: undefined;
	const cancelled = await db
		.update(schema.command)
		.set({ status: 'cancelled', finishedAt: new Date() })
		.where(
			and(
				eq(schema.command.jobId, job.id),
				inArray(schema.command.status, ['queued', 'sent']),
				scopedDevices
			)
		)
		.returning({ id: schema.command.id, deviceId: schema.command.deviceId });
	if (cancelled.length === 0) fail(400, 'nothing');
	await Promise.all(
		cancelled.map((c) => control({ type: 'cancel', commandId: c.id, deviceId: c.deviceId }))
	);
	await audit(
		scope,
		clientIp(req),
		'job.cancel',
		{ type: 'job', id: job.id },
		{ count: cancelled.length }
	);
	return { cancelled: cancelled.length };
}

// ---------------------------------------------------------------------------
// Alert rules & channels
// ---------------------------------------------------------------------------

const KINDS: Record<
	string,
	{ unit: boolean; usesDuration: boolean; min: number; max: number; defaultDuration: number }
> = {
	offline: { unit: false, usesDuration: true, min: 0, max: 0, defaultDuration: 10 },
	disk_usage: { unit: true, usesDuration: true, min: 1, max: 100, defaultDuration: 15 },
	cpu_usage: { unit: true, usesDuration: true, min: 1, max: 100, defaultDuration: 15 },
	temp_high: { unit: true, usesDuration: true, min: 1, max: 150, defaultDuration: 5 },
	mem_usage: { unit: true, usesDuration: true, min: 1, max: 100, defaultDuration: 15 },
	agent_version: { unit: false, usesDuration: false, min: 0, max: 0, defaultDuration: 1 },
	etap_version: { unit: false, usesDuration: false, min: 0, max: 0, defaultDuration: 1 }
};

async function alertsMeta(scope: Scope) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const rules = await db
		.select({
			id: schema.alertRule.id,
			name: schema.alertRule.name,
			kind: schema.alertRule.kind,
			threshold: schema.alertRule.threshold,
			durationMin: schema.alertRule.durationMin,
			severity: schema.alertRule.severity,
			schoolId: schema.alertRule.schoolId,
			schoolName: schema.school.name,
			channelIds: schema.alertRule.channelIds,
			enabled: schema.alertRule.enabled,
			createdAt: schema.alertRule.createdAt,
			openCount: dsql<number>`(select count(*) from alert a where a.rule_id = ${schema.alertRule.id} and a.status <> 'resolved')`
		})
		.from(schema.alertRule)
		.leftJoin(schema.school, eq(schema.school.id, schema.alertRule.schoolId))
		.where(
			scope.schoolIds
				? or(isNull(schema.alertRule.schoolId), schoolWhere(scope, schema.alertRule.schoolId))
				: undefined
		)
		.orderBy(asc(schema.alertRule.name));

	const channels = await db
		.select()
		.from(schema.notificationChannel)
		.orderBy(asc(schema.notificationChannel.name));
	const blocked = new Set<string>();
	if (scope.schoolIds) {
		const all = await db
			.select({ schoolId: schema.alertRule.schoolId, channelIds: schema.alertRule.channelIds })
			.from(schema.alertRule);
		for (const r of all) {
			if (!can(scope, 'manage_alerts', r.schoolId)) for (const c of r.channelIds) blocked.add(c);
		}
	}
	return {
		rules: rules.map((r) => ({
			...r,
			openCount: Number(r.openCount),
			manageable: can(scope, 'manage_alerts', r.schoolId)
		})),
		channels: channels.map((c) => ({
			id: c.id,
			name: c.name,
			kind: c.kind,
			enabled: c.enabled,
			config: blocked.has(c.id) ? null : c.config,
			manageable: can(scope, 'manage_alerts') && !blocked.has(c.id),
			usedBy: rules.filter((r) => r.channelIds.includes(c.id)).map((r) => r.name)
		})),
		kinds: Object.keys(KINDS),
		canManageGlobal: can(scope, 'manage_alerts') && scope.schoolIds === null,
		schools: await db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name))
	};
}

async function assertChannelAssignable(scope: Scope, channelIds: string[]) {
	if (!scope.schoolIds) return;
	for (const channelId of channelIds) {
		const used = await db
			.select({ schoolId: schema.alertRule.schoolId })
			.from(schema.alertRule)
			.where(dsql`${channelId}::uuid = any(${schema.alertRule.channelIds})`);
		if (used.some((r) => !can(scope, 'manage_alerts', r.schoolId))) fail(403, 'Forbidden');
	}
}

async function saveRule(scope: Scope, req: Request, ruleId?: string) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 120);
	if (!name) fail(400, 'name');
	const kind = text(input.kind, 40);
	const meta = KINDS[kind];
	if (!meta) fail(400, 'kind');
	const severity = text(input.severity, 20);
	if (!['critical', 'warning', 'info'].includes(severity)) fail(400, 'severity');
	const schoolId = input.schoolId === null || input.schoolId === '' ? null : uuid(input.schoolId);
	if (input.schoolId && !schoolId) fail(400, 'schoolId');
	if (!can(scope, 'manage_alerts', schoolId)) fail(403, 'Forbidden');
	const threshold = meta.unit ? Number(input.threshold) : 0;
	if (meta.unit && (!Number.isFinite(threshold) || threshold < meta.min || threshold > meta.max))
		fail(400, 'threshold');
	const durationMin = meta.usesDuration
		? Math.floor(Number(input.durationMin ?? meta.defaultDuration))
		: meta.defaultDuration;
	if (!Number.isFinite(durationMin) || durationMin < 1 || durationMin > 1440) fail(400, 'duration');
	const channelIds = strArray(input.channelIds, 20);
	if (channelIds.length) {
		const found = await db
			.select({ id: schema.notificationChannel.id })
			.from(schema.notificationChannel)
			.where(inArray(schema.notificationChannel.id, channelIds));
		if (found.length !== channelIds.length) fail(400, 'channels');
		await assertChannelAssignable(scope, channelIds);
	}
	const values = {
		name,
		kind: kind as (typeof schema.alertRule.kind.enumValues)[number],
		threshold,
		durationMin,
		severity: severity as (typeof schema.alertRule.severity.enumValues)[number],
		schoolId,
		channelIds,
		enabled: bool(input.enabled)
	};
	if (ruleId) {
		const [existing] = await db
			.select()
			.from(schema.alertRule)
			.where(eq(schema.alertRule.id, ruleId));
		if (!existing) fail(404, 'Not found');
		if (!can(scope, 'manage_alerts', existing.schoolId)) fail(403, 'Forbidden');
		await db.update(schema.alertRule).set(values).where(eq(schema.alertRule.id, ruleId));
		await audit(
			scope,
			clientIp(req),
			'alert_rule.update',
			{ type: 'alert_rule', id: ruleId },
			values
		);
		return { id: ruleId, created: false };
	}
	const [row] = await db
		.insert(schema.alertRule)
		.values(values)
		.returning({ id: schema.alertRule.id });
	await audit(
		scope,
		clientIp(req),
		'alert_rule.create',
		{ type: 'alert_rule', id: row.id },
		values
	);
	return { id: row.id, created: true };
}

async function toggleRule(scope: Scope, ruleId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const input = await body(req);
	const [existing] = await db
		.select()
		.from(schema.alertRule)
		.where(eq(schema.alertRule.id, ruleId));
	if (!existing) fail(404, 'Not found');
	if (!can(scope, 'manage_alerts', existing.schoolId)) fail(403, 'Forbidden');
	const enabled = bool(input.enabled);
	await db.update(schema.alertRule).set({ enabled }).where(eq(schema.alertRule.id, ruleId));
	await audit(
		scope,
		clientIp(req),
		enabled ? 'alert_rule.enable' : 'alert_rule.disable',
		{ type: 'alert_rule', id: ruleId },
		{ name: existing.name }
	);
	return { id: ruleId, enabled };
}

async function deleteRule(scope: Scope, ruleId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const [existing] = await db
		.select()
		.from(schema.alertRule)
		.where(eq(schema.alertRule.id, ruleId));
	if (!existing) fail(404, 'Not found');
	if (!can(scope, 'manage_alerts', existing.schoolId)) fail(403, 'Forbidden');
	await db.delete(schema.alertRule).where(eq(schema.alertRule.id, ruleId));
	await audit(
		scope,
		clientIp(req),
		'alert_rule.delete',
		{ type: 'alert_rule', id: ruleId },
		{ name: existing.name, kind: existing.kind }
	);
	return { id: ruleId };
}

async function saveChannel(scope: Scope, req: Request, channelId?: string) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 120);
	const kind = text(input.kind, 20);
	if (!name) fail(400, 'name');
	if (!['email', 'telegram', 'webhook'].includes(kind)) fail(400, 'kind');
	let config: Record<string, unknown>;
	if (kind === 'email') {
		const recipients = (Array.isArray(input.to) ? input.to : text(input.to, 2000).split(/[\s,;]+/))
			.filter((v): v is string => typeof v === 'string')
			.map((v) => v.trim().toLowerCase())
			.filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
		if (!recipients.length) fail(400, 'to');
		config = { to: [...new Set(recipients)].slice(0, 50) };
	} else if (kind === 'telegram') {
		const chatId = text(input.chatId, 64);
		if (!/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) fail(400, 'chatId');
		config = { chatId };
	} else {
		const url = text(input.url, 2000);
		try {
			const parsed = new URL(url);
			if (!['http:', 'https:'].includes(parsed.protocol)) fail(400, 'url');
		} catch {
			fail(400, 'url');
		}
		config = { url };
	}
	if (channelId) {
		const [existing] = await db
			.select()
			.from(schema.notificationChannel)
			.where(eq(schema.notificationChannel.id, channelId));
		if (!existing) fail(404, 'Not found');
		if (scope.schoolIds) {
			const used = await db
				.select({ schoolId: schema.alertRule.schoolId })
				.from(schema.alertRule)
				.where(dsql`${channelId}::uuid = any(${schema.alertRule.channelIds})`);
			if (used.some((r) => !can(scope, 'manage_alerts', r.schoolId))) fail(403, 'Forbidden');
		}
		await db
			.update(schema.notificationChannel)
			.set({
				name,
				kind: kind as (typeof schema.notificationChannel.kind.enumValues)[number],
				config,
				enabled: bool(input.enabled)
			})
			.where(eq(schema.notificationChannel.id, channelId));
		await audit(
			scope,
			clientIp(req),
			'notification_channel.update',
			{ type: 'notification_channel', id: channelId },
			{ name, kind }
		);
		return { id: channelId, created: false };
	}
	const [row] = await db
		.insert(schema.notificationChannel)
		.values({
			name,
			kind: kind as (typeof schema.notificationChannel.kind.enumValues)[number],
			config,
			enabled: bool(input.enabled)
		})
		.returning({ id: schema.notificationChannel.id });
	await audit(
		scope,
		clientIp(req),
		'notification_channel.create',
		{ type: 'notification_channel', id: row.id },
		{ name, kind }
	);
	return { id: row.id, created: true };
}

async function deleteChannel(scope: Scope, channelId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const [existing] = await db
		.select()
		.from(schema.notificationChannel)
		.where(eq(schema.notificationChannel.id, channelId));
	if (!existing) fail(404, 'Not found');
	if (scope.schoolIds) {
		const used = await db
			.select({ schoolId: schema.alertRule.schoolId })
			.from(schema.alertRule)
			.where(dsql`${channelId}::uuid = any(${schema.alertRule.channelIds})`);
		if (used.some((r) => !can(scope, 'manage_alerts', r.schoolId))) fail(403, 'Forbidden');
	}
	await db.transaction(async (tx) => {
		await tx
			.update(schema.alertRule)
			.set({ channelIds: dsql`array_remove(${schema.alertRule.channelIds}, ${channelId}::uuid)` })
			.where(dsql`${channelId}::uuid = any(${schema.alertRule.channelIds})`);
		await tx.delete(schema.notificationChannel).where(eq(schema.notificationChannel.id, channelId));
	});
	await audit(
		scope,
		clientIp(req),
		'notification_channel.delete',
		{ type: 'notification_channel', id: channelId },
		{ name: existing.name, kind: existing.kind }
	);
	return { id: channelId };
}

// ---------------------------------------------------------------------------
// Enrollment
// ---------------------------------------------------------------------------

async function enrollment(scope: Scope) {
	if (!can(scope, 'enroll')) fail(403, 'Forbidden');
	const now = new Date();
	const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
	const [rooms, tokens, recent, [enrolledWeek]] = await Promise.all([
		db
			.select({
				id: schema.room.id,
				schoolId: schema.room.schoolId,
				name: schema.room.name,
				block: schema.room.block,
				floor: schema.room.floor
			})
			.from(schema.room)
			.where(schoolWhere(scope, schema.room.schoolId))
			.orderBy(asc(schema.room.block), asc(schema.room.floor), asc(schema.room.name)),
		db
			.select({
				id: schema.enrollmentToken.id,
				label: schema.enrollmentToken.label,
				schoolId: schema.enrollmentToken.schoolId,
				schoolName: schema.school.name,
				roomName: schema.room.name,
				uses: schema.enrollmentToken.uses,
				maxUses: schema.enrollmentToken.maxUses,
				expiresAt: schema.enrollmentToken.expiresAt,
				createdAt: schema.enrollmentToken.createdAt
			})
			.from(schema.enrollmentToken)
			.innerJoin(schema.school, eq(schema.school.id, schema.enrollmentToken.schoolId))
			.leftJoin(schema.room, eq(schema.room.id, schema.enrollmentToken.roomId))
			.where(
				and(
					isNull(schema.enrollmentToken.revokedAt),
					gt(schema.enrollmentToken.expiresAt, now),
					dsql`${schema.enrollmentToken.uses} < ${schema.enrollmentToken.maxUses}`,
					schoolWhere(scope, schema.enrollmentToken.schoolId)
				)
			)
			.orderBy(asc(schema.enrollmentToken.expiresAt)),
		db
			.select({
				id: schema.device.id,
				name: schema.device.name,
				hostname: schema.device.hostname,
				serial: schema.device.serial,
				status: schema.device.status,
				agentVersion: schema.device.agentVersion,
				enrolledAt: schema.device.enrolledAt,
				schoolName: schema.school.name,
				roomName: schema.room.name
			})
			.from(schema.device)
			.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
			.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
			.where(and(isNull(schema.device.revokedAt), schoolWhere(scope, schema.device.schoolId)))
			.orderBy(desc(schema.device.enrolledAt))
			.limit(20),
		db
			.select({ n: count() })
			.from(schema.device)
			.where(
				and(
					isNull(schema.device.revokedAt),
					gte(schema.device.enrolledAt, weekAgo),
					schoolWhere(scope, schema.device.schoolId)
				)
			)
	]);
	const [latest] = await db
		.select({ version: schema.agentRelease.version })
		.from(schema.agentRelease)
		.orderBy(desc(schema.agentRelease.uploadedAt))
		.limit(1);
	return {
		rooms,
		tokens,
		recent,
		enrolledWeek: Number(enrolledWeek?.n ?? 0),
		latestRelease: latest?.version ?? null,
		canManageReleases: can(scope, 'manage_users'),
		schools: await db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name))
	};
}

async function createEnrollment(scope: Scope, req: Request) {
	if (!can(scope, 'enroll')) fail(403, 'Forbidden');
	const input = await body(req);
	const schoolId = uuid(input.schoolId);
	if (!schoolId) fail(400, 'invalid_school');
	await ensureSchool(scope, schoolId);
	const roomId = input.roomId ? uuid(input.roomId) : null;
	if (input.roomId && !roomId) fail(400, 'invalid_room');
	if (roomId) {
		const [room] = await db
			.select({ id: schema.room.id })
			.from(schema.room)
			.where(and(eq(schema.room.id, roomId), eq(schema.room.schoolId, schoolId)));
		if (!room) fail(400, 'invalid_room');
	}
	const label = text(input.label, 80);
	if (!label) fail(400, 'invalid_label');
	const maxUses = Math.floor(Number(input.maxUses));
	if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 500) fail(400, 'invalid_max_uses');
	const expiry = text(input.expiry, 10);
	const days = expiry === '1d' ? 1 : expiry === '30d' ? 30 : expiry === '7d' ? 7 : 0;
	if (!days) fail(400, 'invalid_expiry');
	const expiresAt = new Date(Date.now() + days * 86_400_000);
	const token = enrollCode();
	const [row] = await db
		.insert(schema.enrollmentToken)
		.values({
			tokenHash: sha256Hex(normalizeEnrollToken(token)),
			label,
			schoolId,
			roomId,
			maxUses,
			expiresAt,
			createdBy: scope.userId
		})
		.returning({ id: schema.enrollmentToken.id });
	await audit(
		scope,
		clientIp(req),
		'enrollment_token.create',
		{ type: 'enrollment_token', id: row.id },
		{
			label,
			schoolId,
			roomId,
			maxUses,
			expiresAt: expiresAt.toISOString()
		}
	);
	const origin = env.webOrigin.replace(/\/$/, '');
	return {
		id: row.id,
		label,
		token,
		command: `wget -qO- ${origin}/i/${token} | sudo sh`,
		script: renderInstallScript({ origin, token }),
		maxUses,
		expiresAt
	};
}

async function revokeEnrollment(scope: Scope, tokenId: string, req: Request) {
	if (!can(scope, 'enroll')) fail(403, 'Forbidden');
	const [t] = await db
		.select()
		.from(schema.enrollmentToken)
		.where(eq(schema.enrollmentToken.id, tokenId));
	if (!t) fail(404, 'Not found');
	if (!can(scope, 'enroll', t.schoolId)) fail(403, 'Forbidden');
	await db
		.update(schema.enrollmentToken)
		.set({ revokedAt: dsql`coalesce(${schema.enrollmentToken.revokedAt}, now())` })
		.where(eq(schema.enrollmentToken.id, tokenId));
	await audit(
		scope,
		clientIp(req),
		'enrollment_token.revoke',
		{ type: 'enrollment_token', id: tokenId },
		{ label: t.label }
	);
	return { id: tokenId };
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

function checkScript(input: Record<string, unknown>) {
	const name = text(input.name, 120);
	if (!name) fail(400, 'name');
	const description = text(input.description, 1000) || null;
	const interpreter = text(input.interpreter, 20);
	if (!['bash', 'python3'].includes(interpreter)) fail(400, 'interpreter');
	const timeoutSec = Math.floor(Number(input.timeoutSec));
	if (!Number.isFinite(timeoutSec) || timeoutSec < 1 || timeoutSec > 3600) fail(400, 'timeout');
	const raw = typeof input.body === 'string' ? input.body : '';
	if (!raw.trim()) fail(400, 'body');
	const body = raw.replace(/\r\n?/g, '\n').endsWith('\n')
		? raw.replace(/\r\n?/g, '\n')
		: `${raw.replace(/\r\n?/g, '\n')}\n`;
	if (new TextEncoder().encode(body).length > 256 * 1024) fail(400, 'body_size');
	return { name, description, interpreter: interpreter as 'bash' | 'python3', timeoutSec, body };
}

function signatureFor(body: string) {
	const sha256 = sha256Hex(body);
	return { sha256, signature: secrets.signer.signDigest(sha256) };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A superadmin may create a shared (null) script; school admins only for their schools. */
async function resolveScriptSchool(scope: Scope, raw: unknown): Promise<string | null> {
	const value = typeof raw === 'string' ? raw.trim() : '';
	if (scope.schoolIds === null) {
		if (!value) return null;
		if (!UUID_RE.test(value)) fail(400, 'school');
		const [row] = await db
			.select({ id: schema.school.id })
			.from(schema.school)
			.where(eq(schema.school.id, value));
		if (!row) fail(400, 'school');
		return value;
	}
	const chosen = value || (scope.schoolIds.length === 1 ? scope.schoolIds[0] : '');
	if (!chosen || !scope.schoolIds.includes(chosen)) fail(400, 'school');
	return chosen;
}

function mayEditScript(scope: Scope, schoolId: string | null) {
	return (
		scope.role === 'superadmin' || (schoolId !== null && !!scope.schoolIds?.includes(schoolId))
	);
}

async function createScript(scope: Scope, req: Request) {
	if (!can(scope, 'manage_scripts')) fail(403, 'Forbidden');
	const input = await body(req);
	const value = checkScript(input);
	const schoolId = await resolveScriptSchool(scope, input.schoolId);
	const signed = signatureFor(value.body);
	const [row] = await db
		.insert(schema.script)
		.values({
			...value,
			schoolId,
			...signed,
			version: 1,
			updatedBy: scope.userId,
			updatedAt: new Date()
		})
		.returning({ id: schema.script.id, version: schema.script.version });
	await audit(
		scope,
		clientIp(req),
		'script.create',
		{ type: 'script', id: row.id, schoolId },
		{ name: value.name, version: row.version, sha256: signed.sha256 }
	);
	return row;
}

async function updateScript(scope: Scope, scriptId: string, req: Request) {
	if (!can(scope, 'manage_scripts')) fail(403, 'Forbidden');
	const [existing] = await db
		.select({ schoolId: schema.script.schoolId })
		.from(schema.script)
		.where(eq(schema.script.id, scriptId));
	if (!existing) fail(404, 'Not found');
	if (!mayEditScript(scope, existing.schoolId)) fail(403, 'Forbidden');
	const value = checkScript(await body(req));
	const signed = signatureFor(value.body);
	const [row] = await db
		.update(schema.script)
		.set({
			...value,
			...signed,
			version: dsql`${schema.script.version} + 1`,
			updatedBy: scope.userId,
			updatedAt: new Date()
		})
		.where(eq(schema.script.id, scriptId))
		.returning({ id: schema.script.id, version: schema.script.version });
	if (!row) fail(404, 'Not found');
	await audit(
		scope,
		clientIp(req),
		'script.update',
		{ type: 'script', id: row.id, schoolId: existing.schoolId },
		{ name: value.name, version: row.version, sha256: signed.sha256 }
	);
	return row;
}

async function deleteScript(scope: Scope, scriptId: string, req: Request) {
	if (!can(scope, 'manage_scripts')) fail(403, 'Forbidden');
	const [existing] = await db
		.select({ schoolId: schema.script.schoolId })
		.from(schema.script)
		.where(eq(schema.script.id, scriptId));
	if (!existing) fail(404, 'Not found');
	if (!mayEditScript(scope, existing.schoolId)) fail(403, 'Forbidden');
	const [row] = await db
		.delete(schema.script)
		.where(eq(schema.script.id, scriptId))
		.returning({ id: schema.script.id, name: schema.script.name, version: schema.script.version });
	if (!row) fail(404, 'Not found');
	await audit(
		scope,
		clientIp(req),
		'script.delete',
		{ type: 'script', id: row.id, schoolId: existing.schoolId },
		{ name: row.name, version: row.version }
	);
	return row;
}

async function seedScripts(scope: Scope, req: Request) {
	if (!can(scope, 'manage_scripts') || scope.role !== 'superadmin') fail(403, 'Forbidden');
	const [{ n }] = await db.select({ n: count() }).from(schema.script);
	if (Number(n) > 0) fail(409, 'not_empty');
	const examples = [
		{
			name: 'Tarayıcı önbelleklerini temizle',
			description:
				'Tüm öğretmen hesaplarında Firefox ve Chromium önbelleğini siler. Yer imleri ve parolalar korunur.',
			interpreter: 'bash' as const,
			timeoutSec: 300,
			body: `#!/bin/bash\nset -u\nfor home in /home/*/; do\n  user=$(basename "$home")\n  id "$user" >/dev/null 2>&1 || continue\n  for dir in "$home.cache/mozilla/firefox" "$home.cache/chromium" "$home.cache/google-chrome"; do\n    [ -d "$dir" ] && find "$dir" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + && echo "cleared: $dir"\n  done\ndone\n`
		},
		{
			name: 'Oturum yöneticisini yeniden başlat',
			description: 'LightDM giriş ekranını yeniden başlatır. Açık oturum kapanır.',
			interpreter: 'bash' as const,
			timeoutSec: 60,
			body: `#!/bin/bash\nset -eu\nsystemctl restart lightdm.service\nsleep 3\nsystemctl is-active lightdm.service\n`
		},
		{
			name: '/home disk kullanım raporu',
			description: 'Her kullanıcı klasörünün boyutunu listeler; hiçbir dosyayı değiştirmez.',
			interpreter: 'python3' as const,
			timeoutSec: 300,
			body: `#!/usr/bin/env python3\nimport os, shutil\nusage = shutil.disk_usage('/home')\nprint(f"/home: {usage.used / 2**30:.1f} GiB used, {usage.free / 2**30:.1f} GiB free")\nfor e in sorted(os.scandir('/home'), key=lambda e: e.name):\n    if e.is_dir(follow_symlinks=False):\n        total = sum(os.lstat(os.path.join(r, f)).st_size for r, _, fs in os.walk(e.path) for f in fs)\n        print(f"{total / 2**20:10.1f} MiB  {e.name}")\n`
		}
	];
	const created = [];
	for (const example of examples) {
		const signed = signatureFor(example.body);
		const [row] = await db
			.insert(schema.script)
			.values({ ...example, ...signed, version: 1, updatedBy: scope.userId, updatedAt: new Date() })
			.returning({ id: schema.script.id, version: schema.script.version });
		created.push(row);
		await audit(
			scope,
			clientIp(req),
			'script.create',
			{ type: 'script', id: row.id },
			{ name: example.name, version: 1, source: 'examples' }
		);
	}
	return { seeded: created.length };
}

// ---------------------------------------------------------------------------
// Software policies
// ---------------------------------------------------------------------------

async function softwareOptions(scope: Scope) {
	const groups = await db
		.select({
			id: schema.deviceGroup.id,
			name: schema.deviceGroup.name,
			schoolId: schema.deviceGroup.schoolId,
			schoolName: schema.school.name
		})
		.from(schema.deviceGroup)
		.leftJoin(schema.school, eq(schema.school.id, schema.deviceGroup.schoolId))
		.where(
			scope.schoolIds === null
				? undefined
				: or(isNull(schema.deviceGroup.schoolId), schoolWhere(scope, schema.deviceGroup.schoolId))
		)
		.orderBy(asc(schema.deviceGroup.name));
	return {
		groups: groups.filter((g) =>
			g.schoolId ? can(scope, 'manage_software', g.schoolId) : scope.schoolIds === null
		),
		schools: await db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name)),
		canCreateGlobal: can(scope, 'manage_software') && scope.schoolIds === null,
		canManage: can(scope, 'manage_software')
	};
}

async function assertPolicyManageable(scope: Scope, policyId: string) {
	const [existing] = await db
		.select()
		.from(schema.packagePolicy)
		.where(eq(schema.packagePolicy.id, policyId));
	if (!existing) fail(404, 'Not found');
	const [group] = existing.groupId
		? await db
				.select({ schoolId: schema.deviceGroup.schoolId })
				.from(schema.deviceGroup)
				.where(eq(schema.deviceGroup.id, existing.groupId))
		: [undefined];
	const owner = existing.schoolId ?? group?.schoolId ?? null;
	if (owner ? !can(scope, 'manage_software', owner) : scope.schoolIds !== null)
		fail(403, 'Forbidden');
	return existing;
}

async function savePolicy(scope: Scope, req: Request, policyId?: string) {
	if (!can(scope, 'manage_software')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 120);
	if (!name) fail(400, 'name');
	const scopeKind = text(input.scope, 20);
	if (!['global', 'school', 'group'].includes(scopeKind)) fail(400, 'scope');
	const schoolId = scopeKind === 'school' ? uuid(input.schoolId) : null;
	const groupId = scopeKind === 'group' ? uuid(input.groupId) : null;
	if (scopeKind === 'school' && !schoolId) fail(400, 'school');
	if (scopeKind === 'group' && !groupId) fail(400, 'group');
	if (schoolId && !can(scope, 'manage_software', schoolId)) fail(403, 'Forbidden');
	if (groupId) {
		const [g] = await db
			.select({ schoolId: schema.deviceGroup.schoolId })
			.from(schema.deviceGroup)
			.where(eq(schema.deviceGroup.id, groupId));
		if (!g) fail(400, 'group');
		if (g.schoolId ? !can(scope, 'manage_software', g.schoolId) : scope.schoolIds !== null)
			fail(403, 'Forbidden');
	}
	if (!schoolId && !groupId && scope.schoolIds !== null) fail(403, 'Forbidden');
	const required = parsePackages(input.required);
	const forbidden = parsePackages(input.forbidden);
	if (!required.length && !forbidden.length && !text(input.targetEtapVersion, 40))
		fail(400, 'empty_rules');
	const overlap = required.filter((p) => forbidden.includes(p));
	if (overlap.length) fail(400, `overlap:${overlap.join(',')}`);
	const targetEtapVersion = text(input.targetEtapVersion, 40) || null;
	if (targetEtapVersion && !/^[0-9][0-9A-Za-z.+~-]{0,31}$/.test(targetEtapVersion))
		fail(400, 'target');
	const values = {
		name,
		schoolId,
		groupId,
		required,
		forbidden,
		targetEtapVersion,
		enabled: bool(input.enabled)
	};
	if (policyId) {
		await assertPolicyManageable(scope, policyId);
		await db.update(schema.packagePolicy).set(values).where(eq(schema.packagePolicy.id, policyId));
		await audit(
			scope,
			clientIp(req),
			'package_policy.update',
			{ type: 'package_policy', id: policyId },
			values
		);
		return { id: policyId, created: false };
	}
	const [row] = await db
		.insert(schema.packagePolicy)
		.values(values)
		.returning({ id: schema.packagePolicy.id });
	await audit(
		scope,
		clientIp(req),
		'package_policy.create',
		{ type: 'package_policy', id: row.id },
		values
	);
	return { id: row.id, created: true };
}

function parsePackages(value: unknown): string[] {
	const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [];
	const out = [
		...new Set(
			raw
				.filter((v): v is string => typeof v === 'string')
				.map((v) => v.trim())
				.filter(Boolean)
		)
	];
	if (out.some((p) => !/^[a-z0-9][a-z0-9+.-]*$/.test(p))) fail(400, 'invalid_packages');
	return out.slice(0, 200);
}

async function togglePolicy(scope: Scope, policyId: string, req: Request) {
	if (!can(scope, 'manage_software')) fail(403, 'Forbidden');
	const input = await body(req);
	const existing = await assertPolicyManageable(scope, policyId);
	const enabled = bool(input.enabled);
	await db
		.update(schema.packagePolicy)
		.set({ enabled })
		.where(eq(schema.packagePolicy.id, policyId));
	await audit(
		scope,
		clientIp(req),
		enabled ? 'package_policy.enable' : 'package_policy.disable',
		{ type: 'package_policy', id: policyId },
		{ name: existing.name }
	);
	return { id: policyId, enabled };
}

async function deletePolicy(scope: Scope, policyId: string, req: Request) {
	if (!can(scope, 'manage_software')) fail(403, 'Forbidden');
	const existing = await assertPolicyManageable(scope, policyId);
	await db.delete(schema.packagePolicy).where(eq(schema.packagePolicy.id, policyId));
	await audit(
		scope,
		clientIp(req),
		'package_policy.delete',
		{ type: 'package_policy', id: policyId },
		{ name: existing.name }
	);
	return { id: policyId };
}

async function softwareDetail(scope: Scope, url: URL) {
	const tab = url.searchParams.get('tab') ?? 'updates';
	const schoolParam = url.searchParams.get('school');
	const schoolId = schoolParam && UUID.test(schoolParam) ? schoolParam : null;
	const base = and(
		isNull(schema.device.revokedAt),
		schoolWhere(scope, schema.device.schoolId),
		schoolId ? eq(schema.device.schoolId, schoolId) : undefined
	);
	const [counts] = await db
		.select({
			total: count(),
			pending: dsql<number>`count(*) filter (where coalesce(${schema.device.upgradableCount}, 0) > 0)`
		})
		.from(schema.device)
		.where(base);
	const [upgradable] = await db
		.select({ n: dsql<number>`count(*)::int` })
		.from(schema.deviceUpgradable)
		.innerJoin(schema.device, eq(schema.device.id, schema.deviceUpgradable.deviceId))
		.where(base);
	const [packages] = await db
		.select({ n: dsql<number>`count(distinct ${schema.devicePackage.name})::int` })
		.from(schema.devicePackage)
		.innerJoin(schema.device, eq(schema.device.id, schema.devicePackage.deviceId))
		.where(base);

	const policies = await db
		.select({
			id: schema.packagePolicy.id,
			name: schema.packagePolicy.name,
			schoolId: schema.packagePolicy.schoolId,
			schoolName: schema.school.name,
			groupId: schema.packagePolicy.groupId,
			groupName: schema.deviceGroup.name,
			groupSchoolId: schema.deviceGroup.schoolId,
			required: schema.packagePolicy.required,
			forbidden: schema.packagePolicy.forbidden,
			targetEtapVersion: schema.packagePolicy.targetEtapVersion,
			enabled: schema.packagePolicy.enabled,
			createdAt: schema.packagePolicy.createdAt
		})
		.from(schema.packagePolicy)
		.leftJoin(schema.school, eq(schema.school.id, schema.packagePolicy.schoolId))
		.leftJoin(schema.deviceGroup, eq(schema.deviceGroup.id, schema.packagePolicy.groupId))
		.where(
			scope.schoolIds === null
				? undefined
				: or(
						and(isNull(schema.packagePolicy.schoolId), isNull(schema.packagePolicy.groupId)),
						and(isNull(schema.deviceGroup.schoolId), isNotNullGroup(schema.packagePolicy.groupId)),
						scope.schoolIds.length
							? inArray(schema.packagePolicy.schoolId, scope.schoolIds)
							: undefined,
						scope.schoolIds.length
							? inArray(schema.deviceGroup.schoolId, scope.schoolIds)
							: undefined
					)
		)
		.orderBy(asc(schema.packagePolicy.name));

	let updates: unknown = null;
	let versions: unknown = null;
	let inventory: unknown = null;
	if (tab === 'updates') {
		updates = await db
			.select({
				id: schema.device.id,
				name: schema.device.name,
				schoolName: schema.school.name,
				roomName: schema.room.name,
				status: schema.device.status,
				pending: schema.device.upgradableCount
			})
			.from(schema.device)
			.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
			.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
			.where(and(base, dsql`coalesce(${schema.device.upgradableCount}, 0) > 0`))
			.orderBy(asc(schema.school.name), asc(schema.device.name))
			.limit(1000);
	} else if (tab === 'versions') {
		versions = await db
			.select({
				schoolName: schema.school.name,
				version: schema.device.etapVersion,
				agentVersion: schema.device.agentVersion,
				boards: count()
			})
			.from(schema.device)
			.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
			.where(base)
			.groupBy(schema.school.name, schema.device.etapVersion, schema.device.agentVersion)
			.orderBy(asc(schema.school.name));
	} else if (tab === 'inventory') {
		const q = text(url.searchParams.get('q'), 100);
		const rows = await db
			.select({
				name: schema.devicePackage.name,
				boards: dsql<number>`count(distinct ${schema.devicePackage.deviceId})`,
				versions: dsql<number>`count(distinct ${schema.devicePackage.version})`
			})
			.from(schema.devicePackage)
			.innerJoin(schema.device, eq(schema.device.id, schema.devicePackage.deviceId))
			.where(and(base, q ? ilike(schema.devicePackage.name, `%${q}%`) : undefined))
			.groupBy(schema.devicePackage.name)
			.orderBy(
				desc(dsql`count(distinct ${schema.devicePackage.deviceId})`),
				asc(schema.devicePackage.name)
			)
			.limit(100);
		inventory = rows.map((r) => ({ ...r, boards: Number(r.boards), versions: Number(r.versions) }));
	}

	return {
		tab,
		strip: {
			total: Number(counts?.total ?? 0),
			pending: Number(counts?.pending ?? 0),
			upgradablePackages: Number(upgradable?.n ?? 0),
			packages: Number(packages?.n ?? 0),
			policies: policies.filter((p) => p.enabled).length
		},
		policies: policies.map((p) => ({
			...p,
			manageable:
				can(scope, 'manage_software', p.schoolId ?? p.groupSchoolId ?? null) &&
				((p.schoolId ?? p.groupSchoolId) ? true : scope.schoolIds === null)
		})),
		updates,
		versions,
		inventory,
		...(await softwareOptions(scope))
	};
}

// Drizzle does not expose an `isNotNull` import here; this tiny wrapper keeps the query readable.
function isNotNullGroup(column: AnyColumn) {
	return dsql`${column} is not null`;
}

// ---------------------------------------------------------------------------
// Automation & power schedules
// ---------------------------------------------------------------------------

async function automationOptions(scope: Scope) {
	const [schools, groups, scripts, releases] = await Promise.all([
		db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name)),
		db
			.select({
				id: schema.deviceGroup.id,
				name: schema.deviceGroup.name,
				schoolId: schema.deviceGroup.schoolId,
				schoolName: schema.school.name
			})
			.from(schema.deviceGroup)
			.leftJoin(schema.school, eq(schema.school.id, schema.deviceGroup.schoolId))
			.where(
				scope.schoolIds === null
					? undefined
					: or(isNull(schema.deviceGroup.schoolId), schoolWhere(scope, schema.deviceGroup.schoolId))
			)
			.orderBy(asc(schema.deviceGroup.name)),
		db
			.select({ id: schema.script.id, name: schema.script.name, version: schema.script.version })
			.from(schema.script)
			.orderBy(asc(schema.script.name)),
		db
			.select({ version: schema.agentRelease.version, channel: schema.agentRelease.channel })
			.from(schema.agentRelease)
			.innerJoin(
				schema.agentReleaseFile,
				and(
					eq(schema.agentReleaseFile.version, schema.agentRelease.version),
					eq(schema.agentReleaseFile.kind, 'binary')
				)
			)
			.orderBy(desc(schema.agentRelease.uploadedAt))
	]);
	const kinds = commandKinds.filter(
		(k) =>
			k !== 'set_power_schedule' &&
			// Uploading needs the web console; the mobile API has no file store endpoint.
			k !== 'push_file' &&
			k !== 'play_video' &&
			k !== 'play_video_url' &&
			(!privilegedKinds.includes(k) || can(scope, 'manage_software'))
	);
	return {
		schools,
		groups,
		scripts,
		releases,
		kinds,
		canManageGlobal: can(scope, 'manage_alerts') && scope.schoolIds === null
	};
}

function automationSchedule(value: Record<string, unknown>) {
	const frequency = text(value.frequency, 20);
	if (!['daily', 'weekly', 'monthly'].includes(frequency)) fail(400, 'frequency');
	const time = text(value.time, 5) || '03:00';
	if (!TIME.test(time)) fail(400, 'time');
	return {
		frequency: frequency as 'daily' | 'weekly' | 'monthly',
		time,
		weekday: frequency === 'weekly' ? Math.floor(Number(value.weekday ?? 1)) : null,
		dayOfMonth: frequency === 'monthly' ? Math.floor(Number(value.dayOfMonth ?? 1)) : null,
		timezone: 'Europe/Istanbul'
	};
}

async function saveAutomation(scope: Scope, req: Request, automationId?: string) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 120);
	if (!name) fail(400, 'name');
	const kind = text(input.kind, 40) as CommandKind;
	if (!commandKinds.includes(kind) || kind === 'set_power_schedule') fail(400, 'kind');
	if (privilegedKinds.includes(kind) && !can(scope, 'manage_software')) fail(403, 'Forbidden');
	const schedule = automationSchedule((input.schedule ?? {}) as Record<string, unknown>);
	if (
		schedule.frequency === 'weekly' &&
		(!Number.isInteger(schedule.weekday) || schedule.weekday! < 0 || schedule.weekday! > 6)
	)
		fail(400, 'weekday');
	if (
		schedule.frequency === 'monthly' &&
		(!Number.isInteger(schedule.dayOfMonth) ||
			schedule.dayOfMonth! < 1 ||
			schedule.dayOfMonth! > 28)
	)
		fail(400, 'dayOfMonth');
	const args = (input.args && typeof input.args === 'object' ? input.args : {}) as Record<
		string,
		unknown
	>;
	if (kind === 'run_script') {
		const scriptId = uuid(args.scriptId);
		if (!scriptId) fail(400, 'script');
		const [s] = await db
			.select({ id: schema.script.id })
			.from(schema.script)
			.where(eq(schema.script.id, scriptId));
		if (!s) fail(400, 'script');
	} else if (kind === 'agent_update') {
		const version = text(args.version, 64);
		const [r] = await db
			.select({ version: schema.agentRelease.version })
			.from(schema.agentRelease)
			.innerJoin(
				schema.agentReleaseFile,
				and(
					eq(schema.agentReleaseFile.version, schema.agentRelease.version),
					eq(schema.agentReleaseFile.kind, 'binary')
				)
			)
			.where(eq(schema.agentRelease.version, version));
		if (!r) fail(400, 'version');
	} else {
		const parsed = commandArgs[kind].safeParse(args);
		if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? 'args');
	}

	const targetInput = (input.target ?? {}) as Record<string, unknown>;
	const targetKind = text(targetInput.kind, 20);
	let owner: string | null = null;
	let target: Record<string, unknown> = {};
	if (targetKind === 'all') {
		if (scope.schoolIds !== null) fail(403, 'Forbidden');
	} else if (targetKind === 'school') {
		const schoolId = uuid(targetInput.schoolId);
		if (!schoolId) fail(400, 'schoolId');
		if (!can(scope, 'manage_alerts', schoolId)) fail(403, 'Forbidden');
		owner = schoolId;
		target = { schoolIds: [schoolId] };
	} else if (targetKind === 'group') {
		const groupId = uuid(targetInput.groupId);
		if (!groupId) fail(400, 'groupId');
		const [g] = await db
			.select({ schoolId: schema.deviceGroup.schoolId })
			.from(schema.deviceGroup)
			.where(eq(schema.deviceGroup.id, groupId));
		if (!g) fail(400, 'groupId');
		if (!can(scope, 'manage_alerts', g.schoolId)) fail(403, 'Forbidden');
		owner = g.schoolId;
		target = { groupIds: [groupId] };
	} else {
		fail(400, 'scope');
	}

	const values = {
		name,
		schoolId: owner,
		kind,
		args,
		target,
		frequency: schedule.frequency,
		time: schedule.time,
		weekday: schedule.weekday,
		dayOfMonth: schedule.dayOfMonth,
		timezone: schedule.timezone,
		enabled: bool(input.enabled),
		nextRunAt: nextRun(schedule)
	};
	if (automationId) {
		const [existing] = await db
			.select()
			.from(schema.automation)
			.where(eq(schema.automation.id, automationId));
		if (!existing) fail(404, 'Not found');
		if (!can(scope, 'manage_alerts', existing.schoolId)) fail(403, 'Forbidden');
		await db.update(schema.automation).set(values).where(eq(schema.automation.id, automationId));
		await audit(
			scope,
			clientIp(req),
			'automation.update',
			{ type: 'automation', id: automationId },
			values
		);
		return { id: automationId, created: false };
	}
	const [row] = await db
		.insert(schema.automation)
		.values({ ...values, createdBy: scope.userId })
		.returning({ id: schema.automation.id });
	await audit(
		scope,
		clientIp(req),
		'automation.create',
		{ type: 'automation', id: row.id },
		values
	);
	return { id: row.id, created: true };
}

async function runAutomation(scope: Scope, automationId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const [row] = await db
		.select()
		.from(schema.automation)
		.where(eq(schema.automation.id, automationId));
	if (!row) fail(404, 'Not found');
	if (!can(scope, 'manage_alerts', row.schoolId)) fail(403, 'Forbidden');
	const kind = row.kind as CommandKind;
	if (!commandKinds.includes(kind)) fail(400, 'kind');
	if (privilegedKinds.includes(kind) && !can(scope, 'manage_software')) fail(403, 'Forbidden');
	let target = row.target;
	const empty =
		!target.schoolIds?.length &&
		!target.roomIds?.length &&
		!target.groupIds?.length &&
		!target.deviceIds?.length;
	if (empty) {
		const schools = await db
			.select({ id: schema.school.id })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id));
		if (!schools.length) fail(400, 'no_boards');
		target = { schoolIds: schools.map((s) => s.id) };
	}
	try {
		const result = await createCommands(scope, {
			kind,
			args:
				kind === 'agent_update'
					? { ...(row.args as Record<string, unknown>), origin: env.webOrigin }
					: (row.args as Record<string, unknown>),
			target,
			name: `auto:${row.name}`
		});
		await db
			.update(schema.automation)
			.set({ lastRunAt: new Date(), lastJobId: result.jobId, lastError: null })
			.where(eq(schema.automation.id, row.id));
		await audit(
			scope,
			clientIp(req),
			'automation.run',
			{ type: 'automation', id: row.id },
			{ name: row.name, kind, jobId: result.jobId, count: result.count }
		);
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await db
			.update(schema.automation)
			.set({ lastRunAt: new Date(), lastError: message.slice(0, 1000) })
			.where(eq(schema.automation.id, row.id));
		throw error;
	}
}

async function deleteAutomation(scope: Scope, automationId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const [row] = await db
		.select()
		.from(schema.automation)
		.where(eq(schema.automation.id, automationId));
	if (!row) fail(404, 'Not found');
	if (!can(scope, 'manage_alerts', row.schoolId)) fail(403, 'Forbidden');
	await db.delete(schema.automation).where(eq(schema.automation.id, automationId));
	await audit(
		scope,
		clientIp(req),
		'automation.delete',
		{ type: 'automation', id: automationId },
		{ name: row.name, kind: row.kind }
	);
	return { id: automationId };
}

function schedulePayload(value: unknown) {
	const res = powerSchedule.safeParse(value);
	if (!res.success) fail(400, 'schedule');
	const s = res.data;
	if (!s.timezone || s.timezone.length > 64) fail(400, 'timezone');
	const days = new Set(s.days.map((d) => d.weekday));
	if (days.size !== 7 || s.days.length !== 7) fail(400, 'days');
	for (const d of s.days) {
		if (!d.on && !d.off) continue;
		if ((d.on && !TIME.test(d.on)) || (d.off && !TIME.test(d.off))) fail(400, 'days');
		if (d.on && d.off && d.on >= d.off) fail(400, 'days');
	}
	if (s.holidays.length > 400 || s.holidays.some((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h)))
		fail(400, 'holidays');
	return { ...s, holidays: [...new Set(s.holidays)].sort() };
}

async function saveSchedule(scope: Scope, req: Request, scheduleId?: string) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 120);
	if (!name) fail(400, 'name');
	const schedule = schedulePayload(input.schedule);
	const scopeInput = (input.scope ?? {}) as Record<string, unknown>;
	const kind = text(scopeInput.kind, 20);
	let schoolId: string | null = null;
	let groupId: string | null = null;
	if (kind === 'school') {
		schoolId = uuid(scopeInput.schoolId);
		if (!schoolId) fail(400, 'schoolId');
		if (!can(scope, 'manage_alerts', schoolId)) fail(403, 'Forbidden');
	} else if (kind === 'group') {
		groupId = uuid(scopeInput.groupId);
		if (!groupId) fail(400, 'groupId');
		const [g] = await db
			.select({ schoolId: schema.deviceGroup.schoolId })
			.from(schema.deviceGroup)
			.where(eq(schema.deviceGroup.id, groupId));
		if (!g) fail(400, 'groupId');
		if (!can(scope, 'manage_alerts', g.schoolId)) fail(403, 'Forbidden');
	} else if (kind === 'global') {
		if (!can(scope, 'manage_alerts', null) || scope.schoolIds !== null) fail(403, 'Forbidden');
	} else fail(400, 'scope');
	const enabled = bool(input.enabled);
	const values = { name, enabled, schoolId, groupId, schedule: { ...schedule, enabled } };
	if (scheduleId) {
		const [existing] = await db
			.select()
			.from(schema.powerScheduleTable)
			.where(eq(schema.powerScheduleTable.id, scheduleId));
		if (!existing) fail(404, 'Not found');
		const owner = existing.groupId
			? ((
					await db
						.select({ schoolId: schema.deviceGroup.schoolId })
						.from(schema.deviceGroup)
						.where(eq(schema.deviceGroup.id, existing.groupId))
				)[0]?.schoolId ?? null)
			: existing.schoolId;
		if (!can(scope, 'manage_alerts', owner)) fail(403, 'Forbidden');
		await db
			.update(schema.powerScheduleTable)
			.set(values)
			.where(eq(schema.powerScheduleTable.id, scheduleId));
		await audit(
			scope,
			clientIp(req),
			'power_schedule.update',
			{ type: 'power_schedule', id: scheduleId },
			values
		);
		await pushConfig();
		return { id: scheduleId, created: false };
	}
	const [row] = await db
		.insert(schema.powerScheduleTable)
		.values(values)
		.returning({ id: schema.powerScheduleTable.id });
	await audit(
		scope,
		clientIp(req),
		'power_schedule.create',
		{ type: 'power_schedule', id: row.id },
		values
	);
	await pushConfig();
	return { id: row.id, created: true };
}

async function deleteSchedule(scope: Scope, scheduleId: string, req: Request) {
	if (!can(scope, 'manage_alerts')) fail(403, 'Forbidden');
	const [row] = await db
		.select()
		.from(schema.powerScheduleTable)
		.where(eq(schema.powerScheduleTable.id, scheduleId));
	if (!row) fail(404, 'Not found');
	const owner = row.groupId
		? ((
				await db
					.select({ schoolId: schema.deviceGroup.schoolId })
					.from(schema.deviceGroup)
					.where(eq(schema.deviceGroup.id, row.groupId))
			)[0]?.schoolId ?? null)
		: row.schoolId;
	if (!can(scope, 'manage_alerts', owner)) fail(403, 'Forbidden');
	await db.delete(schema.powerScheduleTable).where(eq(schema.powerScheduleTable.id, scheduleId));
	await audit(
		scope,
		clientIp(req),
		'power_schedule.delete',
		{ type: 'power_schedule', id: scheduleId },
		{ name: row.name }
	);
	await pushConfig();
	return { id: scheduleId };
}

async function scheduleOptions(scope: Scope) {
	const groups = await db
		.select({
			id: schema.deviceGroup.id,
			name: schema.deviceGroup.name,
			schoolId: schema.deviceGroup.schoolId,
			schoolName: schema.school.name
		})
		.from(schema.deviceGroup)
		.leftJoin(schema.school, eq(schema.school.id, schema.deviceGroup.schoolId))
		.where(
			scope.schoolIds === null
				? undefined
				: or(isNull(schema.deviceGroup.schoolId), schoolWhere(scope, schema.deviceGroup.schoolId))
		)
		.orderBy(asc(schema.deviceGroup.name));
	const boards = await db
		.select({
			id: schema.device.id,
			name: schema.device.name,
			schoolName: schema.school.name,
			roomName: schema.room.name
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(and(isNull(schema.device.revokedAt), schoolWhere(scope, schema.device.schoolId)))
		.orderBy(asc(schema.school.name), asc(schema.device.name))
		.limit(3000);
	return {
		groups,
		boards,
		schools: await db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name)),
		manageableSchoolIds: (
			await db
				.select({ id: schema.school.id })
				.from(schema.school)
				.where(schoolWhere(scope, schema.school.id))
		)
			.map((s) => s.id)
			.filter((id) => can(scope, 'manage_alerts', id)),
		canManageGlobal: can(scope, 'manage_alerts', null) && scope.schoolIds === null
	};
}

async function effectiveSchedule(scope: Scope, deviceId: string) {
	if (!UUID.test(deviceId)) fail(404, 'Not found');
	const [device] = await db
		.select({
			id: schema.device.id,
			name: schema.device.name,
			schoolId: schema.device.schoolId,
			schoolName: schema.school.name,
			roomName: schema.room.name,
			status: schema.device.status
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(
			and(
				eq(schema.device.id, deviceId),
				isNull(schema.device.revokedAt),
				schoolWhere(scope, schema.device.schoolId)
			)
		);
	if (!device) fail(404, 'Not found');
	const groups = await db
		.select({ id: schema.deviceGroup.id, name: schema.deviceGroup.name })
		.from(schema.deviceGroupMember)
		.innerJoin(schema.deviceGroup, eq(schema.deviceGroup.id, schema.deviceGroupMember.groupId))
		.where(eq(schema.deviceGroupMember.deviceId, device.id));
	const groupIds = groups.map((g) => g.id);
	const rows = await db
		.select()
		.from(schema.powerScheduleTable)
		.where(eq(schema.powerScheduleTable.enabled, true));
	const applicable = rows.filter(
		(r) =>
			(r.groupId && groupIds.includes(r.groupId)) ||
			(!r.groupId && r.schoolId === device.schoolId) ||
			(!r.groupId && !r.schoolId)
	);
	const tier = (r: (typeof applicable)[number]) => (r.groupId ? 3 : r.schoolId ? 2 : 1);
	const winner =
		applicable.sort((a, b) => tier(b) - tier(a) || +b.createdAt - +a.createdAt)[0] ?? null;
	return {
		device: { ...device, schoolId: device.schoolId },
		groups,
		winner: winner
			? {
					id: winner.id,
					name: winner.name,
					tier: winner.groupId ? 'group' : winner.schoolId ? 'school' : 'global',
					schedule: winner.schedule
				}
			: null,
		shadowed: applicable
			.filter((r) => r.id !== winner?.id)
			.map((r) => ({
				id: r.id,
				name: r.name,
				tier: r.groupId ? 'group' : r.schoolId ? 'school' : 'global'
			}))
	};
}

// ---------------------------------------------------------------------------
// Settings, users, agent, releases
// ---------------------------------------------------------------------------

async function settings(scope: Scope) {
	const [me] = await db
		.select({
			name: schema.user.name,
			email: schema.user.email,
			locale: schema.user.locale,
			role: schema.user.role
		})
		.from(schema.user)
		.where(eq(schema.user.id, scope.userId));
	const admin = can(scope, 'manage_users');
	const [users, agentSettings, releases, schools] = await Promise.all([
		admin ? usersList() : Promise.resolve(null),
		admin ? getAgentSettings(db as never) : Promise.resolve(null),
		admin
			? db
					.select({
						version: schema.agentRelease.version,
						channel: schema.agentRelease.channel,
						notes: schema.agentRelease.notes,
						uploadedAt: schema.agentRelease.uploadedAt,
						source: schema.agentRelease.source
					})
					.from(schema.agentRelease)
					.orderBy(desc(schema.agentRelease.uploadedAt))
			: Promise.resolve(null),
		db
			.select({ id: schema.school.id, name: schema.school.name })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name))
	]);
	return {
		profile: {
			id: scope.userId,
			name: me?.name ?? scope.name,
			email: me?.email ?? scope.email,
			locale: me?.locale === 'en' ? 'en' : 'tr',
			role: scope.role
		},
		admin,
		users,
		agent: agentSettings,
		releases,
		schools,
		canManageReleases: admin
	};
}

async function usersList() {
	const now = new Date();
	const [users, links, sessions] = await Promise.all([
		db
			.select({
				id: schema.user.id,
				name: schema.user.name,
				email: schema.user.email,
				role: schema.user.role,
				locale: schema.user.locale,
				createdAt: schema.user.createdAt
			})
			.from(schema.user)
			.orderBy(asc(schema.user.name)),
		db
			.select({
				userId: schema.userSchool.userId,
				schoolId: schema.school.id,
				schoolName: schema.school.name
			})
			.from(schema.userSchool)
			.innerJoin(schema.school, eq(schema.school.id, schema.userSchool.schoolId))
			.orderBy(asc(schema.school.name)),
		db
			.select({
				userId: schema.session.userId,
				active: count(),
				lastSeen: dsql<string>`to_char(max(${schema.session.updatedAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
			})
			.from(schema.session)
			.where(gt(schema.session.expiresAt, now))
			.groupBy(schema.session.userId)
	]);
	return users.map((u) => {
		const s = sessions.find((x) => x.userId === u.id);
		return {
			...u,
			schools: links
				.filter((l) => l.userId === u.id)
				.map((l) => ({ id: l.schoolId, name: l.schoolName })),
			activeSessions: Number(s?.active ?? 0),
			lastSeenAt: s?.lastSeen ?? null
		};
	});
}

async function setUserPassword(userId: string, password: string) {
	const hash = await hashPassword(password);
	const now = new Date();
	const updated = await db
		.update(schema.account)
		.set({ password: hash, updatedAt: now })
		.where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, 'credential')))
		.returning({ id: schema.account.id });
	if (!updated.length) {
		await db.insert(schema.account).values({
			id: crypto.randomUUID(),
			userId,
			accountId: userId,
			providerId: 'credential',
			password: hash,
			createdAt: now,
			updatedAt: now
		});
	}
	await db.delete(schema.session).where(eq(schema.session.userId, userId));
}

async function updateProfile(scope: Scope, req: Request) {
	const input = await body(req);
	const name = text(input.name, 100);
	if (name.length < 2) fail(400, 'invalid_name');
	const locale = text(input.locale, 5) === 'en' ? 'en' : 'tr';
	await db.update(schema.user).set({ name, locale }).where(eq(schema.user.id, scope.userId));
	await audit(
		scope,
		clientIp(req),
		'user.profile_update',
		{ type: 'user', id: scope.userId },
		{ locale }
	);
	return { ok: true };
}

async function changePassword(scope: Scope, req: Request) {
	const input = await body(req);
	const current = text(input.currentPassword, 128);
	const next = text(input.newPassword, 128);
	if (next.length < 8 || next.length > 128) fail(400, 'invalid_password');
	if (next !== text(input.confirmPassword, 128)) fail(400, 'password_mismatch');
	const [account] = await db
		.select()
		.from(schema.account)
		.where(
			and(eq(schema.account.userId, scope.userId), eq(schema.account.providerId, 'credential'))
		);
	if (!account?.password) fail(400, 'wrong_password');
	const { verifyPassword } = await import('better-auth/crypto');
	const valid = await verifyPassword({ hash: account.password, password: current });
	if (!valid) fail(400, 'wrong_password');
	await setUserPassword(scope.userId, next);
	await audit(scope, clientIp(req), 'user.password_change', { type: 'user', id: scope.userId });
	return { ok: true };
}

async function createUser(scope: Scope, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 100);
	if (name.length < 2) fail(400, 'invalid_name');
	const email = text(input.email, 254).toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'invalid_email');
	const role = text(input.role, 20) as Role;
	if (!ROLES.includes(role)) fail(400, 'invalid_role');
	const schoolIds = role === 'superadmin' ? [] : strArray(input.schoolIds);
	if (role !== 'superadmin' && schoolIds.length === 0) fail(400, 'invalid_schools');
	if (schoolIds.length) {
		const found = await db
			.select({ id: schema.school.id })
			.from(schema.school)
			.where(inArray(schema.school.id, schoolIds));
		if (found.length !== schoolIds.length) fail(400, 'invalid_schools');
	}
	const password = text(input.password, 128);
	if (password.length < 8) fail(400, 'invalid_password');
	if (
		await db
			.select({ id: schema.user.id })
			.from(schema.user)
			.where(eq(schema.user.email, email))
			.limit(1)
			.then((r) => r.length > 0)
	)
		fail(409, 'email_taken');
	const id = crypto.randomUUID();
	const hash = await hashPassword(password);
	const now = new Date();
	await db.transaction(async (tx) => {
		await tx.insert(schema.user).values({ id, name, email, emailVerified: true, role });
		await tx.insert(schema.account).values({
			id: crypto.randomUUID(),
			userId: id,
			accountId: id,
			providerId: 'credential',
			password: hash,
			createdAt: now,
			updatedAt: now
		});
		if (schoolIds.length)
			await tx
				.insert(schema.userSchool)
				.values(schoolIds.map((schoolId) => ({ userId: id, schoolId })));
	});
	await audit(
		scope,
		clientIp(req),
		'user.create',
		{ type: 'user', id },
		{ email, role, schoolIds }
	);
	return { id };
}

async function updateUser(scope: Scope, userId: string, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	const input = await body(req);
	const [target] = await db
		.select({ id: schema.user.id, role: schema.user.role, email: schema.user.email })
		.from(schema.user)
		.where(eq(schema.user.id, userId));
	if (!target) fail(404, 'Not found');
	const role = text(input.role, 20) as Role;
	if (!ROLES.includes(role)) fail(400, 'invalid_role');
	const schoolIds = role === 'superadmin' ? [] : strArray(input.schoolIds);
	if (role !== 'superadmin' && schoolIds.length === 0) fail(400, 'invalid_schools');
	if (schoolIds.length) {
		const found = await db
			.select({ id: schema.school.id })
			.from(schema.school)
			.where(inArray(schema.school.id, schoolIds));
		if (found.length !== schoolIds.length) fail(400, 'invalid_schools');
	}
	if (scope.userId === userId && role !== target.role) fail(400, 'self_change');
	if (target.role === 'superadmin' && role !== 'superadmin') {
		const [row] = await db
			.select({ n: count() })
			.from(schema.user)
			.where(eq(schema.user.role, 'superadmin'));
		if (Number(row?.n ?? 0) <= 1) fail(400, 'last_superadmin');
	}
	await db.transaction(async (tx) => {
		await tx.update(schema.user).set({ role }).where(eq(schema.user.id, userId));
		await tx.delete(schema.userSchool).where(eq(schema.userSchool.userId, userId));
		if (schoolIds.length)
			await tx
				.insert(schema.userSchool)
				.values(schoolIds.map((schoolId) => ({ userId, schoolId })));
	});
	await audit(
		scope,
		clientIp(req),
		'user.access_update',
		{ type: 'user', id: userId },
		{ email: target.email, from: target.role, role, schoolIds }
	);
	return { id: userId };
}

async function resetPassword(scope: Scope, userId: string, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	const input = await body(req);
	const password = text(input.password, 128);
	if (password.length < 8) fail(400, 'invalid_password');
	const [target] = await db
		.select({ email: schema.user.email })
		.from(schema.user)
		.where(eq(schema.user.id, userId));
	if (!target) fail(404, 'Not found');
	await setUserPassword(userId, password);
	await audit(
		scope,
		clientIp(req),
		'user.password_reset',
		{ type: 'user', id: userId },
		{ email: target.email }
	);
	return { ok: true };
}

async function lockUser(scope: Scope, userId: string, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	if (scope.userId === userId) fail(400, 'self_change');
	const [target] = await db
		.select({ role: schema.user.role, email: schema.user.email })
		.from(schema.user)
		.where(eq(schema.user.id, userId));
	if (!target) fail(404, 'Not found');
	if (target.role === 'superadmin') {
		const [row] = await db
			.select({ n: count() })
			.from(schema.user)
			.where(eq(schema.user.role, 'superadmin'));
		if (Number(row?.n ?? 0) <= 1) fail(400, 'last_superadmin');
	}
	await setUserPassword(userId, crypto.randomUUID());
	await audit(
		scope,
		clientIp(req),
		'user.lock',
		{ type: 'user', id: userId },
		{ email: target.email }
	);
	return { ok: true };
}

async function deleteUser(scope: Scope, userId: string, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	if (scope.userId === userId) fail(400, 'self_change');
	const [target] = await db
		.select({ role: schema.user.role, email: schema.user.email })
		.from(schema.user)
		.where(eq(schema.user.id, userId));
	if (!target) fail(404, 'Not found');
	if (target.role === 'superadmin') {
		const [row] = await db
			.select({ n: count() })
			.from(schema.user)
			.where(eq(schema.user.role, 'superadmin'));
		if (Number(row?.n ?? 0) <= 1) fail(400, 'last_superadmin');
	}
	await db.delete(schema.user).where(eq(schema.user.id, userId));
	await audit(
		scope,
		clientIp(req),
		'user.delete',
		{ type: 'user', id: userId },
		{ email: target.email, role: target.role }
	);
	return { ok: true };
}

async function saveAgentSettings(scope: Scope, req: Request) {
	if (!can(scope, 'manage_users')) fail(403, 'Forbidden');
	const input = await body(req);
	const num = (key: string, min: number, max: number) => {
		const value = Math.floor(Number(input[key]));
		if (!Number.isFinite(value) || value < min || value > max) fail(400, key);
		return value;
	};
	const value = {
		heartbeatSec: num('heartbeatSec', 10, 300),
		telemetrySec: num('telemetrySec', 15, 3600),
		inventorySec: num('inventorySec', 600, 86_400),
		remoteConsentRequired: bool(input.remoteConsentRequired)
	};
	await setAgentSettings(db as never, value);
	await control({ type: 'config' });
	await audit(
		scope,
		clientIp(req),
		'settings.agent_update',
		{ type: 'setting', id: 'agent' },
		value
	);
	return { ok: true, settings: value };
}

// ---------------------------------------------------------------------------
// School detail / rooms / groups
// ---------------------------------------------------------------------------

async function schoolDetail(scope: Scope, schoolId: string) {
	const [school] = await db
		.select()
		.from(schema.school)
		.where(and(eq(schema.school.id, schoolId), schoolWhere(scope, schema.school.id)));
	if (!school) fail(404, 'Not found');
	const [rooms, groups, members, boards] = await Promise.all([
		db
			.select()
			.from(schema.room)
			.where(eq(schema.room.schoolId, schoolId))
			.orderBy(asc(schema.room.block), asc(schema.room.floor), asc(schema.room.name)),
		db
			.select()
			.from(schema.deviceGroup)
			.where(eq(schema.deviceGroup.schoolId, schoolId))
			.orderBy(asc(schema.deviceGroup.name)),
		db
			.select({
				groupId: schema.deviceGroupMember.groupId,
				deviceId: schema.deviceGroupMember.deviceId
			})
			.from(schema.deviceGroupMember)
			.innerJoin(schema.deviceGroup, eq(schema.deviceGroup.id, schema.deviceGroupMember.groupId))
			.where(eq(schema.deviceGroup.schoolId, schoolId)),
		db
			.select({
				id: schema.device.id,
				name: schema.device.name,
				hostname: schema.device.hostname,
				status: schema.device.status,
				roomId: schema.device.roomId,
				roomName: schema.room.name,
				etapVersion: schema.device.etapVersion
			})
			.from(schema.device)
			.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
			.where(and(eq(schema.device.schoolId, schoolId), isNull(schema.device.revokedAt)))
			.orderBy(asc(schema.device.name))
	]);
	return {
		school,
		rooms,
		groups: groups.map((g) => ({
			...g,
			members: members.filter((m) => m.groupId === g.id).map((m) => m.deviceId)
		})),
		boards,
		canManage: can(scope, 'manage_school', schoolId)
	};
}

async function saveSchool(scope: Scope, req: Request, schoolId?: string) {
	if (!can(scope, 'manage_school')) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 160);
	if (!name) fail(400, 'name');
	const values = {
		name,
		code: text(input.code, 40) || null,
		city: text(input.city, 80) || null,
		district: text(input.district, 80) || null,
		address: text(input.address, 500) || null,
		contactName: text(input.contactName, 120) || null,
		contactPhone: text(input.contactPhone, 40) || null
	};
	if (schoolId) {
		if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
		await db.update(schema.school).set(values).where(eq(schema.school.id, schoolId));
		await audit(scope, clientIp(req), 'school.update', { type: 'school', id: schoolId }, values);
		return { id: schoolId };
	}
	if (scope.schoolIds !== null) fail(403, 'Forbidden');
	const [row] = await db.insert(schema.school).values(values).returning({ id: schema.school.id });
	await audit(scope, clientIp(req), 'school.create', { type: 'school', id: row.id }, values);
	return { id: row.id };
}

async function saveRoom(scope: Scope, schoolId: string, req: Request, roomId?: string) {
	if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 80);
	if (!name) fail(400, 'name');
	const block = text(input.block, 40) || null;
	const floorRaw =
		input.floor === null || input.floor === '' ? null : Math.floor(Number(input.floor));
	if (floorRaw !== null && (!Number.isFinite(floorRaw) || floorRaw < -5 || floorRaw > 100))
		fail(400, 'floor');
	const values = { schoolId, name, block, floor: floorRaw };
	const duplicate = await db
		.select({ id: schema.room.id })
		.from(schema.room)
		.where(
			and(
				eq(schema.room.schoolId, schoolId),
				eq(schema.room.name, name),
				block === null ? isNull(schema.room.block) : eq(schema.room.block, block),
				roomId ? ne(schema.room.id, roomId) : undefined
			)
		);
	if (duplicate.length) fail(409, 'name_taken');
	if (roomId) {
		const [existing] = await db
			.select({ id: schema.room.id })
			.from(schema.room)
			.where(and(eq(schema.room.id, roomId), eq(schema.room.schoolId, schoolId)));
		if (!existing) fail(404, 'Not found');
		await db.update(schema.room).set(values).where(eq(schema.room.id, roomId));
		await audit(scope, clientIp(req), 'room.update', { type: 'room', id: roomId }, values);
		return { id: roomId };
	}
	const [row] = await db.insert(schema.room).values(values).returning({ id: schema.room.id });
	await audit(scope, clientIp(req), 'room.create', { type: 'room', id: row.id }, values);
	return { id: row.id };
}

async function deleteRoom(scope: Scope, schoolId: string, roomId: string, req: Request) {
	if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
	const [room] = await db
		.select()
		.from(schema.room)
		.where(and(eq(schema.room.id, roomId), eq(schema.room.schoolId, schoolId)));
	if (!room) fail(404, 'Not found');
	const [{ n }] = await db
		.select({ n: count() })
		.from(schema.device)
		.where(eq(schema.device.roomId, roomId));
	await db.delete(schema.room).where(eq(schema.room.id, roomId));
	await audit(
		scope,
		clientIp(req),
		'room.delete',
		{ type: 'room', id: roomId },
		{ schoolId, name: room.name, boards: Number(n) }
	);
	return { id: roomId };
}

async function saveGroup(scope: Scope, schoolId: string, req: Request, groupId?: string) {
	if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
	const input = await body(req);
	const name = text(input.name, 80);
	if (!name) fail(400, 'name');
	const color = text(input.color, 20) || null;
	const deviceIds = strArray(input.deviceIds);
	if (deviceIds.length) {
		const own = await db
			.select({ id: schema.device.id })
			.from(schema.device)
			.where(and(inArray(schema.device.id, deviceIds), eq(schema.device.schoolId, schoolId)));
		if (own.length !== deviceIds.length) fail(400, 'foreign_board');
	}
	const duplicate = await db
		.select({ id: schema.deviceGroup.id })
		.from(schema.deviceGroup)
		.where(
			and(
				eq(schema.deviceGroup.schoolId, schoolId),
				eq(schema.deviceGroup.name, name),
				groupId ? ne(schema.deviceGroup.id, groupId) : undefined
			)
		);
	if (duplicate.length) fail(409, 'name_taken');
	if (groupId) {
		const [existing] = await db
			.select()
			.from(schema.deviceGroup)
			.where(and(eq(schema.deviceGroup.id, groupId), eq(schema.deviceGroup.schoolId, schoolId)));
		if (!existing) fail(404, 'Not found');
		await db
			.update(schema.deviceGroup)
			.set({ name, color })
			.where(eq(schema.deviceGroup.id, groupId));
		await db.delete(schema.deviceGroupMember).where(eq(schema.deviceGroupMember.groupId, groupId));
		if (deviceIds.length)
			await db
				.insert(schema.deviceGroupMember)
				.values(deviceIds.map((deviceId) => ({ groupId, deviceId })));
		await pushConfig(deviceIds);
		await audit(
			scope,
			clientIp(req),
			'group.update',
			{ type: 'group', id: groupId },
			{ schoolId, name, color, deviceIds }
		);
		return { id: groupId };
	}
	const [row] = await db
		.insert(schema.deviceGroup)
		.values({ schoolId, name, color })
		.returning({ id: schema.deviceGroup.id });
	if (deviceIds.length)
		await db
			.insert(schema.deviceGroupMember)
			.values(deviceIds.map((deviceId) => ({ groupId: row.id, deviceId })));
	await pushConfig(deviceIds);
	await audit(
		scope,
		clientIp(req),
		'group.create',
		{ type: 'group', id: row.id },
		{ schoolId, name, color, deviceIds }
	);
	return { id: row.id };
}

async function deleteGroup(scope: Scope, schoolId: string, groupId: string, req: Request) {
	if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
	const [group] = await db
		.select()
		.from(schema.deviceGroup)
		.where(and(eq(schema.deviceGroup.id, groupId), eq(schema.deviceGroup.schoolId, schoolId)));
	if (!group) fail(404, 'Not found');
	const members = await db
		.select({ id: schema.deviceGroupMember.deviceId })
		.from(schema.deviceGroupMember)
		.where(eq(schema.deviceGroupMember.groupId, groupId));
	await db.delete(schema.deviceGroup).where(eq(schema.deviceGroup.id, groupId));
	await pushConfig(members.map((m) => m.id));
	await audit(
		scope,
		clientIp(req),
		'group.delete',
		{ type: 'group', id: groupId },
		{ schoolId, name: group.name, members: members.length }
	);
	return { id: groupId };
}

async function assignBoards(scope: Scope, schoolId: string, req: Request) {
	if (!can(scope, 'manage_school', schoolId)) fail(403, 'Forbidden');
	const input = await body(req);
	const deviceIds = strArray(input.deviceIds);
	const rawRoom = input.roomId;
	const roomId = rawRoom === null || rawRoom === '' ? null : uuid(rawRoom);
	if (rawRoom !== null && rawRoom !== '' && !roomId) fail(400, 'invalid_room');
	if (!deviceIds.length) fail(400, 'no_selection');
	if (roomId) {
		const [room] = await db
			.select({ id: schema.room.id })
			.from(schema.room)
			.where(and(eq(schema.room.id, roomId), eq(schema.room.schoolId, schoolId)));
		if (!room) fail(404, 'Not found');
	}
	const own = await db
		.select({ id: schema.device.id })
		.from(schema.device)
		.where(and(inArray(schema.device.id, deviceIds), eq(schema.device.schoolId, schoolId)));
	if (own.length !== deviceIds.length) fail(400, 'foreign_board');
	await db.update(schema.device).set({ roomId }).where(inArray(schema.device.id, deviceIds));
	await audit(
		scope,
		clientIp(req),
		'device.assign_room',
		roomId ? { type: 'room', id: roomId } : undefined,
		{ schoolId, roomId, deviceIds }
	);
	return { count: deviceIds.length };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function handleExtra(
	req: Request,
	url: URL,
	path: string,
	scope: Scope
): Promise<Response | null> {
	const method = req.method;

	const deviceActionMatch = path.match(/^\/api\/v1\/devices\/([^/]+)\/action$/);
	if (deviceActionMatch && method === 'POST')
		return json(await deviceAction(scope, deviceActionMatch[1], req));

	const jobActionMatch = path.match(/^\/api\/v1\/jobs\/([^/]+)\/(retry|cancel)$/);
	if (jobActionMatch && method === 'POST')
		return json(
			await jobAction(scope, jobActionMatch[1], req, jobActionMatch[2] as 'retry' | 'cancel')
		);

	if (path === '/api/v1/alerts/meta' && method === 'GET') return json(await alertsMeta(scope));
	if (path === '/api/v1/alerts/rules' && method === 'POST') return json(await saveRule(scope, req));
	const ruleMatch = path.match(/^\/api\/v1\/alerts\/rules\/([^/]+)$/);
	if (ruleMatch && UUID.test(ruleMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await saveRule(scope, req, ruleMatch[1]));
		if (method === 'DELETE') return json(await deleteRule(scope, ruleMatch[1], req));
	}
	const ruleToggle = path.match(/^\/api\/v1\/alerts\/rules\/([^/]+)\/toggle$/);
	if (ruleToggle && method === 'POST') return json(await toggleRule(scope, ruleToggle[1], req));
	if (path === '/api/v1/alerts/channels' && method === 'POST')
		return json(await saveChannel(scope, req));
	const channelMatch = path.match(/^\/api\/v1\/alerts\/channels\/([^/]+)$/);
	if (channelMatch && UUID.test(channelMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await saveChannel(scope, req, channelMatch[1]));
		if (method === 'DELETE') return json(await deleteChannel(scope, channelMatch[1], req));
	}

	if (path === '/api/v1/enrollment' && method === 'GET') return json(await enrollment(scope));
	if (path === '/api/v1/enrollment' && method === 'POST')
		return json(await createEnrollment(scope, req));
	const enrollMatch = path.match(/^\/api\/v1\/enrollment\/([^/]+)\/revoke$/);
	if (enrollMatch && method === 'POST')
		return json(await revokeEnrollment(scope, enrollMatch[1], req));

	if (path === '/api/v1/scripts' && method === 'POST') return json(await createScript(scope, req));
	if (path === '/api/v1/scripts/seed' && method === 'POST')
		return json(await seedScripts(scope, req));
	const scriptMatch = path.match(/^\/api\/v1\/scripts\/([^/]+)$/);
	if (scriptMatch && UUID.test(scriptMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await updateScript(scope, scriptMatch[1], req));
		if (method === 'DELETE') return json(await deleteScript(scope, scriptMatch[1], req));
	}

	if (path === '/api/v1/software/options' && method === 'GET')
		return json(await softwareOptions(scope));
	if (path === '/api/v1/software/policies' && method === 'POST')
		return json(await savePolicy(scope, req));
	const policyMatch = path.match(/^\/api\/v1\/software\/policies\/([^/]+)$/);
	if (policyMatch && UUID.test(policyMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await savePolicy(scope, req, policyMatch[1]));
		if (method === 'DELETE') return json(await deletePolicy(scope, policyMatch[1], req));
	}
	const policyToggle = path.match(/^\/api\/v1\/software\/policies\/([^/]+)\/toggle$/);
	if (policyToggle && method === 'POST')
		return json(await togglePolicy(scope, policyToggle[1], req));
	if (path === '/api/v1/software/detail' && method === 'GET')
		return json(await softwareDetail(scope, url));

	if (path === '/api/v1/automations/options' && method === 'GET')
		return json(await automationOptions(scope));
	if (path === '/api/v1/automations' && method === 'POST')
		return json(await saveAutomation(scope, req));
	const automationMatch = path.match(/^\/api\/v1\/automations\/([^/]+)$/);
	if (automationMatch && UUID.test(automationMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await saveAutomation(scope, req, automationMatch[1]));
		if (method === 'DELETE') return json(await deleteAutomation(scope, automationMatch[1], req));
	}
	const automationRun = path.match(/^\/api\/v1\/automations\/([^/]+)\/run$/);
	if (automationRun && method === 'POST')
		return json(await runAutomation(scope, automationRun[1], req));

	if (path === '/api/v1/schedules/options' && method === 'GET')
		return json(await scheduleOptions(scope));
	if (path === '/api/v1/schedules' && method === 'POST')
		return json(await saveSchedule(scope, req));
	const scheduleMatch = path.match(/^\/api\/v1\/schedules\/([^/]+)$/);
	if (scheduleMatch && UUID.test(scheduleMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await saveSchedule(scope, req, scheduleMatch[1]));
		if (method === 'DELETE') return json(await deleteSchedule(scope, scheduleMatch[1], req));
	}
	if (path === '/api/v1/schedules/effective' && method === 'GET') {
		const board = url.searchParams.get('board') ?? '';
		return json(await effectiveSchedule(scope, board));
	}

	if (path === '/api/v1/settings' && method === 'GET') return json(await settings(scope));
	if (path === '/api/v1/settings/profile' && method === 'PATCH')
		return json(await updateProfile(scope, req));
	if (path === '/api/v1/settings/password' && method === 'POST')
		return json(await changePassword(scope, req));
	if (path === '/api/v1/settings/agent' && method === 'PATCH')
		return json(await saveAgentSettings(scope, req));
	if (path === '/api/v1/users' && method === 'POST') return json(await createUser(scope, req));
	const userMatch = path.match(/^\/api\/v1\/users\/([^/]+)$/);
	if (userMatch && UUID.test(userMatch[1])) {
		if (method === 'PATCH' || method === 'POST')
			return json(await updateUser(scope, userMatch[1], req));
		if (method === 'DELETE') return json(await deleteUser(scope, userMatch[1], req));
	}
	const userReset = path.match(/^\/api\/v1\/users\/([^/]+)\/reset-password$/);
	if (userReset && method === 'POST') return json(await resetPassword(scope, userReset[1], req));
	const userLock = path.match(/^\/api\/v1\/users\/([^/]+)\/lock$/);
	if (userLock && method === 'POST') return json(await lockUser(scope, userLock[1], req));

	if (path === '/api/v1/schools' && method === 'POST') return json(await saveSchool(scope, req));
	const schoolMatch = path.match(/^\/api\/v1\/schools\/([^/]+)$/);
	if (schoolMatch && UUID.test(schoolMatch[1])) {
		if (method === 'GET') return json(await schoolDetail(scope, schoolMatch[1]));
		if (method === 'PATCH' || method === 'POST')
			return json(await saveSchool(scope, req, schoolMatch[1]));
	}
	if (path === '/api/v1/schools/rooms' && method === 'POST') {
		const input = await body(req);
		const schoolId = uuid(input.schoolId);
		if (!schoolId) fail(400, 'invalid_school');
		return json(await saveRoom(scope, schoolId, req));
	}
	const roomMatch = path.match(/^\/api\/v1\/schools\/([^/]+)\/rooms(?:\/([^/]+))?$/);
	if (roomMatch && UUID.test(roomMatch[1])) {
		if (method === 'POST' && !roomMatch[2]) return json(await saveRoom(scope, roomMatch[1], req));
		if (roomMatch[2] && UUID.test(roomMatch[2])) {
			if (method === 'PATCH' || method === 'POST')
				return json(await saveRoom(scope, roomMatch[1], req, roomMatch[2]));
			if (method === 'DELETE')
				return json(await deleteRoom(scope, roomMatch[1], roomMatch[2], req));
		}
	}
	const groupMatch = path.match(/^\/api\/v1\/schools\/([^/]+)\/groups(?:\/([^/]+))?$/);
	if (groupMatch && UUID.test(groupMatch[1])) {
		if (method === 'POST' && !groupMatch[2])
			return json(await saveGroup(scope, groupMatch[1], req));
		if (groupMatch[2] && UUID.test(groupMatch[2])) {
			if (method === 'PATCH' || method === 'POST')
				return json(await saveGroup(scope, groupMatch[1], req, groupMatch[2]));
			if (method === 'DELETE')
				return json(await deleteGroup(scope, groupMatch[1], groupMatch[2], req));
		}
	}
	const assignMatch = path.match(/^\/api\/v1\/schools\/([^/]+)\/assign$/);
	if (assignMatch && method === 'POST') return json(await assignBoards(scope, assignMatch[1], req));

	return null;
}
