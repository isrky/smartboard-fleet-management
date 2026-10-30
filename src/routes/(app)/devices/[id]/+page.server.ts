import { fail } from '@sveltejs/kit';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { parseRange, rangeSpec } from '$lib/components/devices/metrics';
import { parseTab } from '$lib/components/devices/nav';
import { audit } from '$lib/server/audit';
import { applyEtaRoom, roomKey, sameSchoolCode } from '$lib/server/core/eta';
import { signTicket } from '$lib/server/core/tickets';
import { db } from '$lib/server/db';
import {
	alert,
	alertRule,
	command,
	device,
	deviceEvent,
	deviceGroup,
	deviceGroupMember,
	deviceMetric,
	devicePackage,
	deviceUpgradable,
	remoteSession,
	room,
	school,
	user
} from '$lib/server/db/schema';
import { loadScopedDevice } from '$lib/server/devices/fleet';
import { authorize, can } from '$lib/server/rbac';
import { control, publish } from '$lib/server/realtime';
import { gatewayUrl, secrets } from '$lib/server/secrets';
import type { EtaRegistration } from '$lib/protocol';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

async function metricSeries(deviceId: string, range: ReturnType<typeof parseRange>) {
	const spec = rangeSpec[range];
	// Inline the (constant, integer) bucket size: a bound parameter would make the SELECT and
	// GROUP BY expressions differ and Postgres would reject the query.
	const bucket = sql`date_bin(${sql.raw(`'${Math.trunc(spec.bucketMinutes)} minutes'`)}::interval, ${deviceMetric.ts}, timestamptz '2000-01-01')`;
	const rows = await db
		.select({
			t: sql<number>`extract(epoch from ${bucket}) * 1000`.mapWith(Number),
			cpu: sql<number>`round(avg(${deviceMetric.cpuPct})::numeric, 1)`.mapWith(Number),
			mem: sql<number>`round(avg(${deviceMetric.memPct})::numeric, 1)`.mapWith(Number),
			disk: sql<number>`round(avg(${deviceMetric.diskPct})::numeric, 1)`.mapWith(Number),
			temp: sql<number | null>`round(avg(${deviceMetric.tempC})::numeric, 1)`
		})
		.from(deviceMetric)
		.where(
			and(
				eq(deviceMetric.deviceId, deviceId),
				sql`${deviceMetric.ts} > now() - ${`${spec.hours} hours`}::interval`
			)
		)
		.groupBy(bucket)
		.orderBy(bucket);
	return rows.map((r) => ({ ...r, temp: r.temp == null ? null : Number(r.temp) }));
}

export const load: PageServerLoad = async ({ locals, params, url, depends }) => {
	depends('app:device');
	const scope = authorize(locals, 'view');
	const d = await loadScopedDevice(scope, params.id);
	const tab = parseTab(url.searchParams.get('tab'));
	const range = parseRange(url.searchParams.get('range'));

	const [[place], memberships, [counts], [latestShot]] = await Promise.all([
		db
			.select({
				schoolName: school.name,
				roomName: room.name,
				roomBlock: room.block,
				roomFloor: room.floor
			})
			.from(school)
			.leftJoin(room, and(eq(room.id, sql`${d.roomId}::uuid`), eq(room.schoolId, school.id)))
			.where(eq(school.id, d.schoolId)),
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.where(eq(deviceGroupMember.deviceId, d.id))
			.orderBy(asc(deviceGroup.name)),
		db
			.select({
				openAlerts: sql<number>`(select count(*)::int from ${alert} where ${alert.deviceId} = ${d.id} and ${alert.status} <> 'resolved')`,
				pendingCommands: sql<number>`(select count(*)::int from ${command} where ${command.deviceId} = ${d.id} and ${command.status} in ('queued','sent','acked'))`
			})
			.from(sql`(select 1) as one`),
		db
			.select({ id: command.id, finishedAt: command.finishedAt })
			.from(command)
			.where(
				and(
					eq(command.deviceId, d.id),
					eq(command.kind, 'screenshot'),
					eq(command.status, 'succeeded')
				)
			)
			.orderBy(desc(command.finishedAt))
			.limit(1)
	]);

	const base = {
		tab,
		range,
		device: {
			id: d.id,
			name: d.name,
			hostname: d.hostname,
			serial: d.serial,
			macs: d.macs,
			schoolId: d.schoolId,
			roomId: d.roomId,
			agentVersion: d.agentVersion,
			osPrettyName: d.osPrettyName,
			etapVersion: d.etapVersion,
			kernel: d.kernel,
			displayServer: d.displayServer,
			capabilities: d.capabilities,
			status: d.status,
			lastSeenAt: d.lastSeenAt,
			lastIp: d.lastIp,
			bootTime: d.bootTime,
			hardware: d.hardware,
			telemetry: d.telemetry,
			upgradableCount: d.upgradableCount,
			notes: d.notes,
			enrolledAt: d.enrolledAt,
			revokedAt: d.revokedAt
		},
		place: place ?? { schoolName: '', roomName: null, roomBlock: null, roomFloor: null },
		groups: memberships,
		counts: counts ?? { openAlerts: 0, pendingCommands: 0 },
		latestScreenshot: latestShot ?? null,
		can: {
			command: can(scope, 'command', d.schoolId) && !d.revokedAt,
			remote: can(scope, 'remote', d.schoolId) && !d.revokedAt,
			terminal: can(scope, 'terminal', d.schoolId) && !d.revokedAt,
			manage: can(scope, 'manage_school', d.schoolId),
			ackAlerts: can(scope, 'command', d.schoolId)
		}
	};

	switch (tab) {
		case 'overview':
			return { ...base, metrics: await metricSeries(d.id, range) };
		case 'software': {
			const [packages, upgradable] = await Promise.all([
				db
					.select({ name: devicePackage.name, version: devicePackage.version })
					.from(devicePackage)
					.where(eq(devicePackage.deviceId, d.id))
					.orderBy(asc(devicePackage.name)),
				db
					.select({
						name: deviceUpgradable.name,
						current: deviceUpgradable.current,
						candidate: deviceUpgradable.candidate
					})
					.from(deviceUpgradable)
					.where(eq(deviceUpgradable.deviceId, d.id))
					.orderBy(asc(deviceUpgradable.name))
			]);
			return { ...base, packages, upgradable };
		}
		case 'commands': {
			const commands = await db
				.select({
					id: command.id,
					kind: command.kind,
					status: command.status,
					progress: command.progress,
					progressMessage: command.progressMessage,
					jobId: command.jobId,
					createdAt: command.createdAt,
					sentAt: command.sentAt,
					finishedAt: command.finishedAt,
					deadline: command.deadline,
					createdBy: user.name,
					exitCode: sql<number | null>`(${command.result}->>'exitCode')::int`,
					error: sql<string | null>`${command.result}->>'error'`,
					hasResult: sql<boolean>`${command.result} is not null`
				})
				.from(command)
				.leftJoin(user, eq(user.id, command.createdBy))
				.where(eq(command.deviceId, d.id))
				.orderBy(desc(command.createdAt))
				.limit(100);
			return { ...base, commands };
		}
		case 'events': {
			const [events, alerts] = await Promise.all([
				db
					.select({
						id: deviceEvent.id,
						ts: deviceEvent.ts,
						kind: deviceEvent.kind,
						message: deviceEvent.message
					})
					.from(deviceEvent)
					.where(eq(deviceEvent.deviceId, d.id))
					.orderBy(desc(deviceEvent.ts))
					.limit(200),
				db
					.select({
						id: alert.id,
						status: alert.status,
						severity: alert.severity,
						message: alert.message,
						openedAt: alert.openedAt,
						acknowledgedAt: alert.acknowledgedAt,
						acknowledgedBy: user.name,
						ruleName: alertRule.name,
						ruleKind: alertRule.kind
					})
					.from(alert)
					.innerJoin(alertRule, eq(alertRule.id, alert.ruleId))
					.leftJoin(user, eq(user.id, alert.acknowledgedBy))
					.where(and(eq(alert.deviceId, d.id), ne(alert.status, 'resolved')))
					.orderBy(desc(alert.openedAt))
			]);
			return { ...base, events, alerts };
		}
		case 'admin': {
			if (!base.can.manage) return base;
			const [rooms, groupOptions] = await Promise.all([
				db
					.select({ id: room.id, name: room.name, block: room.block, floor: room.floor })
					.from(room)
					.where(eq(room.schoolId, d.schoolId))
					.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
				db
					.select({ id: deviceGroup.id, name: deviceGroup.name, schoolId: deviceGroup.schoolId })
					.from(deviceGroup)
					.where(or(isNull(deviceGroup.schoolId), eq(deviceGroup.schoolId, d.schoolId)))
					.orderBy(asc(deviceGroup.name))
			]);
			return { ...base, rooms, groupOptions, eta: await etaView(d, place?.roomName ?? null) };
		}
		default:
			return base;
	}
};

/** The board's ETA Kayıt entry, checked against its school and current room. */
async function etaView(
	d: { schoolId: string; etaRegistration: EtaRegistration | null },
	roomName: string | null
) {
	const reg = d.etaRegistration;
	if (!reg) return null;
	const [s] = await db.select({ code: school.code }).from(school).where(eq(school.id, d.schoolId));
	const schoolMatches = sameSchoolCode(reg.schoolCode, s?.code);
	const unit = reg.unitName.trim();
	return {
		...reg,
		schoolMatches,
		inRoom: !!unit && roomName != null && roomKey(unit) === roomKey(roomName),
		applicable: reg.registered && schoolMatches && !!unit
	};
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const uuid = z.string().uuid();
const termSize = z.object({
	cols: z.coerce.number().int().min(1).max(1000),
	rows: z.coerce.number().int().min(1).max(1000)
});

async function form(event: RequestEvent) {
	return event.request.formData();
}

export const actions: Actions = {
	rename: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		const name = String((await form(event)).get('name') ?? '').trim();
		if (name.length < 1 || name.length > 80)
			return fail(400, { action: 'rename', message: 'invalid_name' });
		await db.update(device).set({ name }).where(eq(device.id, d.id));
		await audit(event, 'device.rename', { type: 'device', id: d.id }, { from: d.name, to: name });
		return { action: 'rename', ok: true };
	},

	cancel: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'command', d.schoolId);
		const commandId = uuid.safeParse((await form(event)).get('commandId'));
		if (!commandId.success) return fail(400, { action: 'cancel', message: 'invalid_command' });
		const [row] = await db
			.update(command)
			.set({ status: 'cancelled', finishedAt: new Date() })
			.where(
				and(
					eq(command.id, commandId.data),
					eq(command.deviceId, d.id),
					inArray(command.status, ['queued', 'sent'])
				)
			)
			.returning({ id: command.id, kind: command.kind });
		if (!row) return fail(409, { action: 'cancel', message: 'not_cancellable' });
		await control({ type: 'cancel', commandId: row.id, deviceId: d.id });
		await audit(
			event,
			'command.cancel',
			{ type: 'command', id: row.id },
			{ deviceId: d.id, kind: row.kind }
		);
		return { action: 'cancel', ok: true };
	},

	ack: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'command', d.schoolId);
		const alertId = uuid.safeParse((await form(event)).get('alertId'));
		if (!alertId.success) return fail(400, { action: 'ack', message: 'invalid_alert' });
		const [row] = await db
			.update(alert)
			.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
			.where(and(eq(alert.id, alertId.data), eq(alert.deviceId, d.id), eq(alert.status, 'open')))
			.returning({ id: alert.id, severity: alert.severity });
		if (!row) return fail(409, { action: 'ack', message: 'not_open' });
		await audit(event, 'alert.acknowledge', { type: 'alert', id: row.id }, { deviceId: d.id });
		// Acknowledge from this page must clear the sidebar badge on every open tab, not only here.
		await publish({
			type: 'alert',
			alertId: row.id,
			deviceId: d.id,
			schoolId: d.schoolId,
			status: 'acknowledged',
			severity: row.severity
		});
		return { action: 'ack', ok: true };
	},

	remote: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'remote', d.schoolId);
		if (d.revokedAt) return fail(409, { action: 'remote', message: 'revoked' });
		if (d.status !== 'online') return fail(409, { action: 'remote', message: 'offline' });
		if (!d.capabilities.includes('vnc')) return fail(409, { action: 'remote', message: 'no_vnc' });
		const fd = await form(event);
		const viewOnly = fd.get('viewOnly') === 'on';
		// The board may ask to downscale the framebuffer (e.g. on a slow link). Whitelist the
		// shape so an attacker can never inject arbitrary x11vnc arguments.
		const scaleRaw = String(fd.get('scale') ?? '');
		const scale = /^\d{1,5}x\d{1,5}$/.test(scaleRaw) ? scaleRaw : undefined;

		const sessionId = crypto.randomUUID();
		await db
			.insert(remoteSession)
			.values({ id: sessionId, deviceId: d.id, userId: scope.userId, viewOnly });
		const ticket = signTicket(
			{
				sessionId,
				deviceId: d.id,
				userId: scope.userId,
				viewOnly,
				scale,
				exp: Date.now() + 60_000
			},
			secrets.tunnelSecret
		);
		await audit(event, 'remote.start', { type: 'device', id: d.id }, { sessionId, viewOnly });
		return {
			action: 'remote',
			ok: true,
			remote: {
				sessionId,
				viewOnly,
				url: `${gatewayUrl('/tunnel')}?ticket=${encodeURIComponent(ticket)}`
			}
		};
	},

	terminal: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'terminal', d.schoolId);
		if (d.revokedAt) return fail(409, { action: 'terminal', message: 'revoked' });
		if (d.status !== 'online') return fail(409, { action: 'terminal', message: 'offline' });
		if (!d.capabilities.includes('pty'))
			return fail(409, { action: 'terminal', message: 'no_pty' });
		const data = await form(event);
		const size = termSize.safeParse({ cols: data.get('cols'), rows: data.get('rows') });
		const { cols, rows } = size.success ? size.data : { cols: 80, rows: 24 };

		const sessionId = crypto.randomUUID();
		await db.insert(remoteSession).values({
			id: sessionId,
			deviceId: d.id,
			userId: scope.userId,
			kind: 'pty',
			viewOnly: false
		});
		const ticket = signTicket(
			{
				sessionId,
				deviceId: d.id,
				userId: scope.userId,
				viewOnly: false,
				kind: 'pty',
				cols,
				rows,
				exp: Date.now() + 60_000
			},
			secrets.tunnelSecret
		);
		await audit(event, 'terminal.start', { type: 'device', id: d.id }, { sessionId });
		return {
			action: 'terminal',
			ok: true,
			terminal: { sessionId, url: `${gatewayUrl('/tunnel')}?ticket=${encodeURIComponent(ticket)}` }
		};
	},

	move: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		const raw = String((await form(event)).get('roomId') ?? '');
		let roomId: string | null = null;
		if (raw) {
			const parsed = uuid.safeParse(raw);
			if (!parsed.success) return fail(400, { action: 'move', message: 'invalid_room' });
			const [r] = await db
				.select({ id: room.id })
				.from(room)
				.where(and(eq(room.id, parsed.data), eq(room.schoolId, d.schoolId)));
			if (!r) return fail(400, { action: 'move', message: 'invalid_room' });
			roomId = r.id;
		}
		await db.update(device).set({ roomId }).where(eq(device.id, d.id));
		await audit(event, 'device.move', { type: 'device', id: d.id }, { from: d.roomId, to: roomId });
		return { action: 'move', ok: true };
	},

	applyEta: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		const res = await applyEtaRoom(db, d.id, { overwrite: true });
		if (!res) return fail(400, { action: 'applyEta', message: 'eta_unavailable' });
		await audit(
			event,
			'device.move',
			{ type: 'device', id: d.id },
			{ from: d.roomId, to: res.roomId, source: 'eta_kayit', roomCreated: res.created }
		);
		return { action: 'applyEta', ok: true };
	},

	groups: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		const ids = (await form(event)).getAll('groupId').map(String);
		const parsed = z.array(uuid).max(200).safeParse(ids);
		if (!parsed.success) return fail(400, { action: 'groups', message: 'invalid_group' });
		const allowed = parsed.data.length
			? await db
					.select({ id: deviceGroup.id })
					.from(deviceGroup)
					.where(
						and(
							inArray(deviceGroup.id, parsed.data),
							or(isNull(deviceGroup.schoolId), eq(deviceGroup.schoolId, d.schoolId))
						)
					)
			: [];
		if (allowed.length !== new Set(parsed.data).size)
			return fail(400, { action: 'groups', message: 'invalid_group' });
		await db.transaction(async (tx) => {
			await tx.delete(deviceGroupMember).where(eq(deviceGroupMember.deviceId, d.id));
			if (allowed.length)
				await tx
					.insert(deviceGroupMember)
					.values(allowed.map((g) => ({ groupId: g.id, deviceId: d.id })));
		});
		// Group membership decides which power schedule applies.
		await control({ type: 'config', deviceIds: [d.id] });
		await audit(
			event,
			'device.groups',
			{ type: 'device', id: d.id },
			{ groupIds: allowed.map((g) => g.id) }
		);
		return { action: 'groups', ok: true };
	},

	notes: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		const notes = String((await form(event)).get('notes') ?? '').trim();
		if (notes.length > 4000) return fail(400, { action: 'notes', message: 'too_long' });
		await db
			.update(device)
			.set({ notes: notes || null })
			.where(eq(device.id, d.id));
		await audit(event, 'device.notes', { type: 'device', id: d.id });
		return { action: 'notes', ok: true };
	},

	revoke: async (event) => {
		const scope = authorize(event.locals, 'view');
		const d = await loadScopedDevice(scope, event.params.id);
		authorize(event.locals, 'manage_school', d.schoolId);
		if (d.revokedAt) return fail(409, { action: 'revoke', message: 'already_revoked' });
		const confirm = String((await form(event)).get('confirm') ?? '').trim();
		if (confirm !== d.name) return fail(400, { action: 'revoke', message: 'confirm_mismatch' });
		const cancelled = await db.transaction(async (tx) => {
			await tx
				.update(device)
				.set({ publicKey: null, revokedAt: new Date(), status: 'offline' })
				.where(eq(device.id, d.id));
			return tx
				.update(command)
				.set({ status: 'cancelled', finishedAt: new Date() })
				.where(
					and(eq(command.deviceId, d.id), inArray(command.status, ['queued', 'sent', 'acked']))
				)
				.returning({ id: command.id });
		});
		await control({ type: 'disconnect', deviceId: d.id });
		await audit(
			event,
			'device.revoke',
			{ type: 'device', id: d.id },
			{
				name: d.name,
				serial: d.serial,
				cancelledCommands: cancelled.length
			}
		);
		return { action: 'revoke', ok: true };
	}
};
