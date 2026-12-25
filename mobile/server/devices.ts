// Boards: list, detail, remote sessions and per-board actions (web: /devices, /devices/[id]).
import {
	and,
	asc,
	count,
	desc,
	eq,
	ilike,
	inArray,
	isNull,
	or,
	sql as dsql,
	type SQL
} from 'drizzle-orm';
import { parseRange } from '../../src/lib/components/devices/metrics';
import { applyEtaRoom, etaView } from '../../src/lib/server/core/eta';
import { metricSeries } from '../../src/lib/server/core/metrics';
import { signTicket } from '../../src/lib/server/core/tickets';
import {
	audit,
	can,
	control,
	db,
	publishEvent,
	pushConfig,
	requireAction,
	schema,
	secrets,
	type Scope
} from './context';
import { env } from './env';
import { fail, likePattern, schoolWhere, text, uuidList, uuidOrNull } from './http';
import {
	alertMessage,
	deviceWhere,
	DISK_PCT,
	OPEN_ALERTS,
	PAGE_SIZE,
	pageParam,
	telemetryView
} from './queries';
import { route, type Ctx, type Route } from './router';

const { alert, alertRule, command, device, deviceGroup, deviceGroupMember, room, school, user } =
	schema;
const num = (expr: SQL) => dsql<number>`${expr}`.mapWith(Number);

/** A board in the caller's schools, revoked ones included (their history stays readable). */
async function loadDevice(scope: Scope, deviceId: string) {
	const [row] = await db
		.select()
		.from(device)
		.where(and(eq(device.id, deviceId), schoolWhere(scope, device.schoolId)));
	return row ?? fail(404, 'not_found');
}

async function list({ scope, url }: Ctx) {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const status = url.searchParams.get('status') ?? '';
	const schoolId = uuidOrNull(url.searchParams.get('school'));
	const page = pageParam(url);
	const like = likePattern(q);
	const where = and(
		deviceWhere(scope),
		status === 'online' || status === 'offline' ? eq(device.status, status) : undefined,
		schoolId ? eq(device.schoolId, schoolId) : undefined,
		q
			? or(
					ilike(device.name, like),
					ilike(device.hostname, like),
					ilike(device.serial, like),
					ilike(device.lastIp, like),
					ilike(school.name, like),
					ilike(room.name, like)
				)
			: undefined
	);

	// Same natural order as the console: online boards first, classes 9-12, then the rest.
	const classLabel = dsql`case
		when ${device.name} ~ '^[0-9]' then ${device.name}
		else coalesce(${room.name}, ${device.name})
	end`;
	const classNumber = dsql`coalesce((regexp_match(${classLabel}, '^([0-9]{1,3})'))[1]::int, 0)`;
	const classRank = dsql`case when ${classNumber} between 9 and 12 then ${classNumber} else 100 end`;
	const statusRank = dsql`case when ${device.status} = 'online' then 0 else 1 end`;

	const [[counts], items] = await Promise.all([
		// Counts for the whole filtered set, not just this page.
		db
			.select({
				total: count(),
				online: num(dsql`count(*) filter (where ${device.status} = 'online')`),
				offline: num(dsql`count(*) filter (where ${device.status} = 'offline')`),
				inUse: num(
					dsql`count(*) filter (where ${device.status} = 'online' and coalesce(${device.telemetry}->>'activeUser', '') <> '')`
				),
				updates: num(dsql`count(*) filter (where ${device.upgradableCount} > 0)`),
				pendingUpdates: num(dsql`coalesce(sum(${device.upgradableCount}), 0)`),
				diskHigh: num(dsql`count(*) filter (where ${DISK_PCT} >= 90)`),
				openAlerts: num(dsql`coalesce(sum(${OPEN_ALERTS}), 0)`)
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(where),
		db
			.select({
				id: device.id,
				schoolId: device.schoolId,
				schoolName: school.name,
				roomName: room.name,
				block: room.block,
				floor: room.floor,
				name: device.name,
				hostname: device.hostname,
				status: device.status,
				lastSeenAt: device.lastSeenAt,
				etapVersion: device.etapVersion,
				agentVersion: device.agentVersion,
				upgradableCount: device.upgradableCount,
				telemetry: device.telemetry,
				openAlerts: OPEN_ALERTS
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(where)
			.orderBy(statusRank, classRank, asc(device.name), asc(device.id))
			.limit(PAGE_SIZE)
			.offset((page - 1) * PAGE_SIZE)
	]);
	return {
		items: items.map((d) => ({ ...d, telemetry: telemetryView(d.telemetry) })),
		total: counts.total,
		counts,
		page,
		pageSize: PAGE_SIZE
	};
}

async function detail({ scope, url, p }: Ctx) {
	const d = await loadDevice(scope, p.id);
	const [
		[place],
		groups,
		[counts],
		metrics,
		alerts,
		commands,
		events,
		packages,
		upgradable,
		[shot],
		rooms,
		groupOptions
	] = await Promise.all([
		db
			.select({
				schoolName: school.name,
				schoolCode: school.code,
				roomName: room.name,
				block: room.block,
				floor: room.floor
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(eq(device.id, d.id)),
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.where(eq(deviceGroupMember.deviceId, d.id))
			.orderBy(asc(deviceGroup.name)),
		db
			.select({
				openAlerts: num(
					dsql`(select count(*) from ${alert} where ${alert.deviceId} = ${d.id} and ${alert.status} <> 'resolved')`
				),
				pendingCommands: num(
					dsql`(select count(*) from ${command} where ${command.deviceId} = ${d.id} and ${command.status} in ('queued','sent','acked'))`
				)
			})
			.from(dsql`(select 1) as one`),
		metricSeries(db, d.id, parseRange(url.searchParams.get('range'))),
		db
			.select({
				id: alert.id,
				ruleId: alert.ruleId,
				severity: alert.severity,
				message: alertMessage,
				status: alert.status,
				openedAt: alert.openedAt,
				acknowledgedAt: alert.acknowledgedAt,
				acknowledgedBy: user.name,
				resolvedAt: alert.resolvedAt,
				ruleName: alertRule.name
			})
			.from(alert)
			.innerJoin(alertRule, eq(alertRule.id, alert.ruleId))
			.leftJoin(user, eq(user.id, alert.acknowledgedBy))
			.where(eq(alert.deviceId, d.id))
			.orderBy(desc(alert.openedAt))
			.limit(25),
		db
			.select({
				id: command.id,
				jobId: command.jobId,
				kind: command.kind,
				status: command.status,
				progress: command.progress,
				progressMessage: command.progressMessage,
				error: dsql<string | null>`left(${command.result}->>'error', 1000)`,
				createdAt: command.createdAt,
				finishedAt: command.finishedAt
			})
			.from(command)
			.where(eq(command.deviceId, d.id))
			.orderBy(desc(command.createdAt))
			.limit(100),
		db
			.select({
				id: schema.deviceEvent.id,
				ts: schema.deviceEvent.ts,
				kind: schema.deviceEvent.kind,
				message: schema.deviceEvent.message
			})
			.from(schema.deviceEvent)
			.where(eq(schema.deviceEvent.deviceId, d.id))
			.orderBy(desc(schema.deviceEvent.ts))
			.limit(200),
		db
			.select({ name: schema.devicePackage.name, version: schema.devicePackage.version })
			.from(schema.devicePackage)
			.where(eq(schema.devicePackage.deviceId, d.id))
			.orderBy(asc(schema.devicePackage.name)),
		db
			.select({
				name: schema.deviceUpgradable.name,
				current: schema.deviceUpgradable.current,
				candidate: schema.deviceUpgradable.candidate
			})
			.from(schema.deviceUpgradable)
			.where(eq(schema.deviceUpgradable.deviceId, d.id))
			.orderBy(asc(schema.deviceUpgradable.name)),
		db
			.select({
				commandId: command.id,
				finishedAt: command.finishedAt
			})
			.from(command)
			.where(
				and(
					eq(command.deviceId, d.id),
					eq(command.kind, 'screenshot'),
					eq(command.status, 'succeeded')
				)
			)
			.orderBy(desc(command.finishedAt))
			.limit(1),
		db
			.select({
				id: room.id,
				schoolId: room.schoolId,
				name: room.name,
				block: room.block,
				floor: room.floor
			})
			.from(room)
			.where(eq(room.schoolId, d.schoolId))
			.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name, schoolId: deviceGroup.schoolId })
			.from(deviceGroup)
			.where(or(isNull(deviceGroup.schoolId), eq(deviceGroup.schoolId, d.schoolId)))
			.orderBy(asc(deviceGroup.name))
	]);

	const active = !d.revokedAt;
	return {
		device: {
			id: d.id,
			schoolId: d.schoolId,
			...place,
			roomId: d.roomId,
			name: d.name,
			hostname: d.hostname,
			serial: d.serial,
			macs: d.macs,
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
			telemetry: telemetryView(d.telemetry),
			upgradableCount: d.upgradableCount,
			eta: etaView(d.etaRegistration, place.schoolCode, place.roomName),
			notes: d.notes,
			enrolledAt: d.enrolledAt,
			revokedAt: d.revokedAt
		},
		groups,
		counts,
		metrics: metrics.map((m) => ({
			ts: new Date(m.t).toISOString(),
			cpuPct: m.cpu,
			memPct: m.mem,
			diskPct: m.disk,
			tempC: m.temp
		})),
		alerts,
		commands,
		events,
		packages,
		upgradable,
		// Only a pointer: this answer is refreshed live, and the image is large. The apps read it once
		// from the command's own result.
		latestScreenshot: shot ?? null,
		options: { rooms, groups: groupOptions },
		can: {
			command: active && can(scope, 'command', d.schoolId),
			remote: active && can(scope, 'remote', d.schoolId),
			terminal: active && can(scope, 'terminal', d.schoolId),
			manage: active && can(scope, 'manage_school', d.schoolId),
			ackAlerts: can(scope, 'command', d.schoolId)
		}
	};
}

async function commandResult({ scope, p }: Ctx) {
	const d = await loadDevice(scope, p.id);
	const [row] = await db
		.select({
			id: command.id,
			jobId: command.jobId,
			kind: command.kind,
			status: command.status,
			progress: command.progress,
			progressMessage: command.progressMessage,
			// Never the arguments: they carry script bodies and signed download links.
			result: command.result,
			createdAt: command.createdAt,
			finishedAt: command.finishedAt
		})
		.from(command)
		.where(and(eq(command.id, p.commandId), eq(command.deviceId, d.id)));
	return row ?? fail(404, 'not_found');
}

// ---------------------------------------------------------------------------
// Remote desktop and terminal

/** Checks, records and audits a new session; returns the gateway path that opens it. */
export async function createTunnel(
	{ scope, ip, p }: Ctx,
	kind: 'vnc' | 'pty',
	options: { viewOnly: boolean; scale?: string; depth?: 16; cols?: number; rows?: number }
) {
	const d = await loadDevice(scope, p.id);
	requireAction(scope, kind === 'vnc' ? 'remote' : 'terminal', d.schoolId);
	if (d.revokedAt) fail(409, 'revoked');
	if (d.status !== 'online') fail(409, 'offline');
	if (!d.capabilities.includes(kind)) fail(409, kind === 'vnc' ? 'no_vnc' : 'no_pty');
	const sessionId = crypto.randomUUID();
	const { viewOnly } = options;
	await db
		.insert(schema.remoteSession)
		.values({ id: sessionId, deviceId: d.id, userId: scope.userId, kind, viewOnly });
	const ticket = signTicket(
		{
			sessionId,
			deviceId: d.id,
			userId: scope.userId,
			kind,
			...options,
			exp: Date.now() + 60_000
		},
		secrets.tunnelSecret
	);
	await audit(
		scope,
		ip,
		kind === 'vnc' ? 'remote.start' : 'terminal.start',
		{ type: 'device', id: d.id },
		kind === 'vnc' ? { sessionId, viewOnly } : { sessionId }
	);
	return { sessionId, path: `/tunnel?kind=${kind}&ticket=${encodeURIComponent(ticket)}` };
}

async function openTunnel(
	c: Ctx,
	kind: 'vnc' | 'pty',
	options: Parameters<typeof createTunnel>[2]
) {
	const { sessionId, path } = await createTunnel(c, kind, options);
	return {
		sessionId,
		viewOnly: options.viewOnly,
		url: `${env.devTunnel ?? env.gateway}${path}`,
		webUrl: `${env.webOrigin}/devices/${c.p.id}?tab=${kind === 'vnc' ? 'remote' : 'terminal'}`
	};
}

function remote(c: Ctx) {
	const { viewOnly, scale, depth } = c.input;
	return openTunnel(c, 'vnc', {
		viewOnly: viewOnly === true,
		// Whitelisted shape, so nobody can inject x11vnc arguments.
		scale: typeof scale === 'string' && /^\d{1,5}x\d{1,5}$/.test(scale) ? scale : undefined,
		depth: depth === 16 ? 16 : undefined
	});
}

function terminal(c: Ctx) {
	const size = (value: unknown, fallback: number) =>
		typeof value === 'number' && value >= 1 && value <= 1000 ? Math.floor(value) : fallback;
	return openTunnel(c, 'pty', {
		viewOnly: false,
		cols: size(c.input.cols, 80),
		rows: size(c.input.rows, 24)
	});
}

// ---------------------------------------------------------------------------
// Actions

type Board = Awaited<ReturnType<typeof loadDevice>>;
type Action = (c: Ctx, d: Board) => Promise<Record<string, unknown>>;

const manage: Record<string, Action> = {
	rename: async ({ scope, ip, input }, d) => {
		const name = text(input.name);
		if (name.length < 1 || name.length > 80) fail(400, 'invalid_name');
		await db.update(device).set({ name }).where(eq(device.id, d.id));
		await audit(
			scope,
			ip,
			'device.rename',
			{ type: 'device', id: d.id },
			{ from: d.name, to: name }
		);
		return {};
	},

	move: async ({ scope, ip, input }, d) => {
		let roomId: string | null = null;
		if (input.roomId) {
			roomId = uuidOrNull(input.roomId) ?? fail(400, 'invalid_room');
			const [r] = await db
				.select({ id: room.id })
				.from(room)
				.where(and(eq(room.id, roomId), eq(room.schoolId, d.schoolId)));
			if (!r) fail(400, 'invalid_room');
		}
		await db.update(device).set({ roomId }).where(eq(device.id, d.id));
		await audit(
			scope,
			ip,
			'device.move',
			{ type: 'device', id: d.id },
			{ from: d.roomId, to: roomId }
		);
		return {};
	},

	groups: async ({ scope, ip, input }, d) => {
		const ids = uuidList(input.groupIds, 200);
		if (!Array.isArray(input.groupIds) || ids.length !== new Set(input.groupIds).size)
			fail(400, 'invalid_group');
		const allowed = ids.length
			? await db
					.select({ id: deviceGroup.id })
					.from(deviceGroup)
					.where(
						and(
							inArray(deviceGroup.id, ids),
							or(isNull(deviceGroup.schoolId), eq(deviceGroup.schoolId, d.schoolId))
						)
					)
			: [];
		if (allowed.length !== ids.length) fail(400, 'invalid_group');
		await db.transaction(async (tx) => {
			await tx.delete(deviceGroupMember).where(eq(deviceGroupMember.deviceId, d.id));
			if (ids.length)
				await tx
					.insert(deviceGroupMember)
					.values(ids.map((groupId) => ({ groupId, deviceId: d.id })));
		});
		// Group membership decides which power schedule applies.
		await pushConfig([d.id]);
		await audit(scope, ip, 'device.groups', { type: 'device', id: d.id }, { groupIds: ids });
		return {};
	},

	notes: async ({ scope, ip, input }, d) => {
		const notes = text(input.notes);
		if (notes.length > 4000) fail(400, 'notes_too_long');
		await db
			.update(device)
			.set({ notes: notes || null })
			.where(eq(device.id, d.id));
		await audit(scope, ip, 'device.notes', { type: 'device', id: d.id });
		return {};
	},

	applyEta: async ({ scope, ip }, d) => {
		const res = await applyEtaRoom(db, d.id, { overwrite: true });
		if (!res) return fail(400, 'eta_unavailable');
		await audit(
			scope,
			ip,
			'device.move',
			{ type: 'device', id: d.id },
			{ from: d.roomId, to: res.roomId, source: 'eta_kayit', roomCreated: res.created }
		);
		return { roomId: res.roomId };
	},

	revoke: async ({ scope, ip, input }, d) => {
		if (d.revokedAt) fail(409, 'already_revoked');
		if (text(input.confirm) !== d.name) fail(400, 'confirm_mismatch');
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
		// Drops the board's connection: its key is no longer valid.
		await control({ type: 'disconnect', deviceId: d.id });
		await audit(
			scope,
			ip,
			'device.revoke',
			{ type: 'device', id: d.id },
			{ name: d.name, serial: d.serial, cancelledCommands: cancelled.length }
		);
		return {};
	}
};

const operate: Record<string, Action> = {
	cancel: async ({ scope, ip, input }, d) => {
		const commandId = uuidOrNull(input.commandId) ?? fail(404, 'not_found');
		const [row] = await db
			.update(command)
			.set({ status: 'cancelled', finishedAt: new Date() })
			.where(
				and(
					eq(command.id, commandId),
					eq(command.deviceId, d.id),
					inArray(command.status, ['queued', 'sent'])
				)
			)
			.returning({ id: command.id, kind: command.kind });
		if (!row) fail(409, 'not_cancellable');
		await control({ type: 'cancel', commandId: row.id, deviceId: d.id });
		await audit(
			scope,
			ip,
			'command.cancel',
			// The board's school, so its admin sees the entry.
			{ type: 'command', id: row.id, schoolId: d.schoolId },
			{ deviceId: d.id, kind: row.kind }
		);
		return {};
	},

	ack: async ({ scope, ip, input }, d) => {
		const alertId = uuidOrNull(input.alertId) ?? fail(404, 'not_found');
		const [row] = await db
			.update(alert)
			.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
			.where(and(eq(alert.id, alertId), eq(alert.deviceId, d.id), eq(alert.status, 'open')))
			.returning({ id: alert.id, severity: alert.severity });
		if (!row) fail(409, 'not_open');
		await audit(scope, ip, 'alert.acknowledge', { type: 'alert', id: row.id }, { deviceId: d.id });
		await publishEvent({
			type: 'alert',
			alertId: row.id,
			deviceId: d.id,
			schoolId: d.schoolId,
			status: 'acknowledged',
			severity: row.severity
		});
		return {};
	}
};

async function action(c: Ctx) {
	const name = text(c.input.action);
	const run = Object.hasOwn(manage, name)
		? manage[name]
		: Object.hasOwn(operate, name)
			? operate[name]
			: fail(400, 'unknown_action');
	const d = await loadDevice(c.scope, c.p.id);
	requireAction(c.scope, Object.hasOwn(manage, name) ? 'manage_school' : 'command', d.schoolId);
	return { ok: true, ...(await run(c, d)) };
}

export const deviceRoutes: Route[] = [
	route('GET', '/api/v1/devices', 'view', list),
	route('GET', '/api/v1/devices/:id', 'view', detail),
	route('GET', '/api/v1/devices/:id/commands/:commandId', 'view', commandResult),
	route('POST', '/api/v1/devices/:id/remote', 'remote', remote),
	route('POST', '/api/v1/devices/:id/terminal', 'terminal', terminal),
	route('POST', '/api/v1/devices/:id/action', 'command', action)
];
