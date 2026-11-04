// Experimental mobile API. Native iOS/Android clients talk to this Bun server instead of the
// SvelteKit HTML/form endpoints. It reads the same database and shares better-auth sessions,
// RBAC scope, audit log, tickets and the gateway's LISTEN/NOTIFY channels.
import {
	and,
	asc,
	count,
	desc,
	eq,
	gte,
	ilike,
	inArray,
	isNull,
	ne,
	or,
	sql as dsql,
	type AnyColumn,
	type SQL
} from 'drizzle-orm';
import { commandKinds, type CommandKind } from '../../src/lib/protocol';
import type { JobTarget } from '../../src/lib/server/db/schema';
import { nextRun, type AutomationSchedule } from '../../src/lib/server/automation/schedule';
import { signTicket } from '../../src/lib/server/core/tickets';
import { sha256Hex, verifyEd25519 } from '../../src/lib/server/core/crypto';
import { createCommands, privilegedKinds } from './commands';
import {
	audit,
	auth,
	can,
	clientIp,
	control,
	db,
	HttpError,
	permissions,
	publishEvent,
	requireScope,
	schema,
	secrets,
	schoolOf,
	subscribe,
	type Scope
} from './context';
import { env } from './env';
import { handleExtra } from './expand';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 40;

const CORS: Record<string, string> = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'authorization, content-type',
	'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
	'access-control-expose-headers': 'set-auth-token'
};

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', ...CORS }
	});
}

function withCors(res: Response): Response {
	const headers = new Headers(res.headers);
	for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
	return new Response(res.body, { status: res.status, headers });
}

function id(value: string | undefined): string {
	if (!value || !UUID.test(value)) throw new HttpError(404, 'Not found');
	return value;
}

function pageParam(url: URL): number {
	const n = Number(url.searchParams.get('page') ?? 1);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

function schoolWhere(scope: Scope, column: AnyColumn): SQL | undefined {
	if (scope.schoolIds === null) return undefined;
	if (scope.schoolIds.length === 0) return dsql`false`;
	return inArray(column, scope.schoolIds);
}

function deviceWhere(scope: Scope): SQL | undefined {
	return and(isNull(schema.device.revokedAt), schoolWhere(scope, schema.device.schoolId));
}

const OPEN_ALERTS = dsql<number>`(select count(*) from alert a where a.device_id = ${schema.device.id} and a.status <> 'resolved')`;
const TELEMETRY_DISK = dsql<number>`coalesce((${schema.device.telemetry}->>'diskPct')::float8, 0)`;
const TELEMETRY_TEMP = dsql<number>`(${schema.device.telemetry}->>'tempC')::float8`;

async function loadDevice(scope: Scope, deviceId: string) {
	const [row] = await db
		.select({
			id: schema.device.id,
			schoolId: schema.device.schoolId,
			schoolName: schema.school.name,
			roomId: schema.device.roomId,
			roomName: schema.room.name,
			block: schema.room.block,
			floor: schema.room.floor,
			name: schema.device.name,
			hostname: schema.device.hostname,
			serial: schema.device.serial,
			macs: schema.device.macs,
			agentVersion: schema.device.agentVersion,
			osPrettyName: schema.device.osPrettyName,
			etapVersion: schema.device.etapVersion,
			kernel: schema.device.kernel,
			displayServer: schema.device.displayServer,
			capabilities: schema.device.capabilities,
			status: schema.device.status,
			lastSeenAt: schema.device.lastSeenAt,
			lastIp: schema.device.lastIp,
			bootTime: schema.device.bootTime,
			hardware: schema.device.hardware,
			telemetry: schema.device.telemetry,
			upgradableCount: schema.device.upgradableCount,
			etaRegistration: schema.device.etaRegistration,
			notes: schema.device.notes,
			enrolledAt: schema.device.enrolledAt,
			revokedAt: schema.device.revokedAt
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(and(eq(schema.device.id, deviceId), deviceWhere(scope)));
	if (!row) throw new HttpError(404, 'Not found');
	return row;
}

async function deviceGroups(deviceId: string) {
	return db
		.select({ id: schema.deviceGroup.id, name: schema.deviceGroup.name })
		.from(schema.deviceGroupMember)
		.innerJoin(schema.deviceGroup, eq(schema.deviceGroup.id, schema.deviceGroupMember.groupId))
		.where(eq(schema.deviceGroupMember.deviceId, deviceId))
		.orderBy(asc(schema.deviceGroup.name));
}

async function dashboard(scope: Scope) {
	const where = deviceWhere(scope);
	const [deviceCounts] = await db
		.select({
			total: count(),
			online: dsql<number>`count(*) filter (where ${schema.device.status} = 'online')`,
			offline: dsql<number>`count(*) filter (where ${schema.device.status} = 'offline')`,
			pendingUpdates: dsql<number>`coalesce(sum(${schema.device.upgradableCount}), 0)::int`
		})
		.from(schema.device)
		.where(where);

	const [alertCounts] = await db
		.select({
			open: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open')`,
			critical: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'critical')`,
			warning: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'warning')`,
			info: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'info')`,
			acknowledged: dsql<number>`count(*) filter (where ${schema.alert.status} = 'acknowledged')`
		})
		.from(schema.alert)
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.where(and(ne(schema.alert.status, 'resolved'), schoolWhere(scope, schema.device.schoolId)));

	const [failed] = await db
		.select({ n: count() })
		.from(schema.command)
		.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
		.where(
			and(
				eq(schema.command.status, 'failed'),
				gte(schema.command.finishedAt, new Date(Date.now() - 24 * 3600_000)),
				schoolWhere(scope, schema.device.schoolId)
			)
		);

	const attention = await db
		.select({
			id: schema.device.id,
			name: schema.device.name,
			schoolName: schema.school.name,
			roomName: schema.room.name,
			block: schema.room.block,
			floor: schema.room.floor,
			status: schema.device.status,
			lastSeenAt: schema.device.lastSeenAt,
			telemetry: schema.device.telemetry,
			upgradableCount: schema.device.upgradableCount,
			openAlerts: OPEN_ALERTS
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(
			and(
				where,
				or(eq(schema.device.status, 'offline'), gte(TELEMETRY_DISK, 90), gte(TELEMETRY_TEMP, 80))
			)
		)
		.orderBy(
			dsql`case when ${schema.device.status} = 'offline' then 0 else 1 end`,
			asc(schema.device.lastSeenAt)
		)
		.limit(12);

	const health = await db
		.select({
			schoolId: schema.school.id,
			schoolName: schema.school.name,
			total: count(),
			online: dsql<number>`count(*) filter (where ${schema.device.status} = 'online')`,
			alerts: dsql<number>`(select count(*) from alert a join device d2 on d2.id = a.device_id where d2.school_id = ${schema.school.id} and a.status <> 'resolved')`
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.where(where)
		.groupBy(schema.school.id, schema.school.name)
		.orderBy(asc(schema.school.name));

	const etapVersions = await db
		.select({ version: schema.device.etapVersion, count: count() })
		.from(schema.device)
		.where(where)
		.groupBy(schema.device.etapVersion)
		.orderBy(desc(count()));

	const agentVersions = await db
		.select({ version: schema.device.agentVersion, count: count() })
		.from(schema.device)
		.where(where)
		.groupBy(schema.device.agentVersion)
		.orderBy(desc(count()));

	const recentAlerts = await db
		.select({
			id: schema.alert.id,
			severity: schema.alert.severity,
			message: schema.alert.message,
			status: schema.alert.status,
			openedAt: schema.alert.openedAt,
			deviceId: schema.device.id,
			deviceName: schema.device.name,
			schoolName: schema.school.name,
			ruleName: schema.alertRule.name
		})
		.from(schema.alert)
		.innerJoin(schema.alertRule, eq(schema.alertRule.id, schema.alert.ruleId))
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.where(and(ne(schema.alert.status, 'resolved'), schoolWhere(scope, schema.device.schoolId)))
		.orderBy(desc(schema.alert.openedAt))
		.limit(5);

	const recentJobs = await db
		.selectDistinct({
			id: schema.job.id,
			name: schema.job.name,
			kind: schema.job.kind,
			createdAt: schema.job.createdAt
		})
		.from(schema.job)
		.innerJoin(schema.command, eq(schema.command.jobId, schema.job.id))
		.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
		.where(schoolWhere(scope, schema.device.schoolId))
		.orderBy(desc(schema.job.createdAt))
		.limit(5);

	return {
		counts: {
			devices: Number(deviceCounts?.total ?? 0),
			online: Number(deviceCounts?.online ?? 0),
			offline: Number(deviceCounts?.offline ?? 0),
			pendingUpdates: Number(deviceCounts?.pendingUpdates ?? 0),
			openAlerts: Number(alertCounts?.open ?? 0) + Number(alertCounts?.acknowledged ?? 0),
			failedCommands: Number(failed?.n ?? 0)
		},
		alertCounts: {
			open: Number(alertCounts?.open ?? 0),
			critical: Number(alertCounts?.critical ?? 0),
			warning: Number(alertCounts?.warning ?? 0),
			info: Number(alertCounts?.info ?? 0),
			acknowledged: Number(alertCounts?.acknowledged ?? 0)
		},
		attention: attention.map((d) => ({ ...d, openAlerts: Number(d.openAlerts) })),
		health: health.map((h) => ({
			...h,
			total: Number(h.total),
			online: Number(h.online),
			alerts: Number(h.alerts)
		})),
		versions: {
			etap: etapVersions.map((v) => ({ ...v, count: Number(v.count) })),
			agent: agentVersions.map((v) => ({ ...v, count: Number(v.count) }))
		},
		recentAlerts,
		recentJobs
	};
}

async function listDevices(scope: Scope, url: URL) {
	const q = (url.searchParams.get('q') ?? '').trim();
	const status = url.searchParams.get('status') ?? '';
	const school = url.searchParams.get('school') ?? '';
	const page = pageParam(url);
	const where = and(
		deviceWhere(scope),
		status === 'online' || status === 'offline' ? eq(schema.device.status, status) : undefined,
		school && UUID.test(school) ? eq(schema.device.schoolId, school) : undefined,
		q
			? or(
					ilike(schema.device.name, `%${q}%`),
					ilike(schema.device.hostname, `%${q}%`),
					ilike(schema.device.serial, `%${q}%`),
					ilike(schema.school.name, `%${q}%`),
					ilike(schema.room.name, `%${q}%`)
				)
			: undefined
	);

	// Counts for the whole filtered set, not just this page: the list is paginated, so adding up
	// the visible rows made the app's strip disagree with the console (and with itself).
	const [counts] = await db
		.select({
			total: count(),
			online: dsql<number>`count(*) filter (where ${schema.device.status} = 'online')`,
			offline: dsql<number>`count(*) filter (where ${schema.device.status} = 'offline')`,
			inUse: dsql<number>`count(*) filter (where ${schema.device.status} = 'online' and coalesce(${schema.device.telemetry}->>'activeUser', '') <> '')`,
			updates: dsql<number>`count(*) filter (where ${schema.device.upgradableCount} > 0)`,
			pendingUpdates: dsql<number>`coalesce(sum(${schema.device.upgradableCount}), 0)`,
			diskHigh: dsql<number>`count(*) filter (where coalesce((${schema.device.telemetry}->>'diskPct')::numeric, 0) >= 90)`,
			openAlerts: dsql<number>`coalesce(sum(${OPEN_ALERTS}), 0)`
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(where);

	// Same natural order as the console: online boards first, classes 9-12, then the rest.
	const classLabel = dsql`case
		when ${schema.device.name} ~ '^[0-9]' then ${schema.device.name}
		else coalesce(${schema.room.name}, ${schema.device.name})
	end`;
	const classNumber = dsql`coalesce((regexp_match(${classLabel}, '^([0-9]{1,3})'))[1]::int, 0)`;
	const classRank = dsql`case when ${classNumber} between 9 and 12 then ${classNumber} else 100 end`;
	const statusRank = dsql`case when ${schema.device.status} = 'online' then 0 else 1 end`;

	const items = await db
		.select({
			id: schema.device.id,
			schoolId: schema.device.schoolId,
			schoolName: schema.school.name,
			roomName: schema.room.name,
			block: schema.room.block,
			floor: schema.room.floor,
			name: schema.device.name,
			hostname: schema.device.hostname,
			status: schema.device.status,
			lastSeenAt: schema.device.lastSeenAt,
			etapVersion: schema.device.etapVersion,
			agentVersion: schema.device.agentVersion,
			upgradableCount: schema.device.upgradableCount,
			telemetry: schema.device.telemetry,
			openAlerts: OPEN_ALERTS
		})
		.from(schema.device)
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(where)
		.orderBy(statusRank, classRank, asc(schema.device.name), asc(schema.device.id))
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);

	const numbers = Object.fromEntries(
		Object.entries(counts ?? {}).map(([key, value]) => [key, Number(value ?? 0)])
	);
	return {
		items: items.map((d) => ({ ...d, openAlerts: Number(d.openAlerts) })),
		total: numbers.total ?? 0,
		counts: {
			total: numbers.total ?? 0,
			online: numbers.online ?? 0,
			offline: numbers.offline ?? 0,
			inUse: numbers.inUse ?? 0,
			updates: numbers.updates ?? 0,
			pendingUpdates: numbers.pendingUpdates ?? 0,
			diskHigh: numbers.diskHigh ?? 0,
			openAlerts: numbers.openAlerts ?? 0
		},
		page,
		pageSize: PAGE_SIZE
	};
}

async function deviceDetail(scope: Scope, deviceId: string, url: URL) {
	const device = await loadDevice(scope, deviceId);
	const groups = await deviceGroups(deviceId);
	const [counts] = await db
		.select({
			openAlerts: count(),
			pendingCommands: dsql<number>`(select count(*)::int from ${schema.command} where ${schema.command.deviceId} = ${deviceId} and ${schema.command.status} in ('queued','sent','acked'))`
		})
		.from(schema.alert)
		.where(and(eq(schema.alert.deviceId, deviceId), ne(schema.alert.status, 'resolved')));

	const range = url.searchParams.get('range') ?? '6h';
	const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 6;
	const metrics = (
		await db
			.select({
				ts: schema.deviceMetric.ts,
				cpuPct: schema.deviceMetric.cpuPct,
				memPct: schema.deviceMetric.memPct,
				diskPct: schema.deviceMetric.diskPct,
				tempC: schema.deviceMetric.tempC
			})
			.from(schema.deviceMetric)
			.where(
				and(
					eq(schema.deviceMetric.deviceId, deviceId),
					gte(schema.deviceMetric.ts, new Date(Date.now() - hours * 3600_000))
				)
			)
			.orderBy(desc(schema.deviceMetric.ts))
			.limit(360)
	).reverse();

	const alerts = await db
		.select({
			id: schema.alert.id,
			severity: schema.alert.severity,
			message: schema.alert.message,
			status: schema.alert.status,
			openedAt: schema.alert.openedAt,
			acknowledgedAt: schema.alert.acknowledgedAt,
			acknowledgedBy: schema.alert.acknowledgedBy,
			resolvedAt: schema.alert.resolvedAt,
			ruleName: schema.alertRule.name
		})
		.from(schema.alert)
		.innerJoin(schema.alertRule, eq(schema.alertRule.id, schema.alert.ruleId))
		.where(eq(schema.alert.deviceId, deviceId))
		.orderBy(desc(schema.alert.openedAt))
		.limit(25);

	const commands = await db
		.select({
			id: schema.command.id,
			jobId: schema.command.jobId,
			kind: schema.command.kind,
			status: schema.command.status,
			progress: schema.command.progress,
			progressMessage: schema.command.progressMessage,
			createdAt: schema.command.createdAt,
			finishedAt: schema.command.finishedAt
		})
		.from(schema.command)
		.where(eq(schema.command.deviceId, deviceId))
		.orderBy(desc(schema.command.createdAt))
		.limit(25);

	const events = await db
		.select({
			id: schema.deviceEvent.id,
			ts: schema.deviceEvent.ts,
			kind: schema.deviceEvent.kind,
			message: schema.deviceEvent.message
		})
		.from(schema.deviceEvent)
		.where(eq(schema.deviceEvent.deviceId, deviceId))
		.orderBy(desc(schema.deviceEvent.ts))
		.limit(30);

	const packages = await db
		.select({ name: schema.devicePackage.name, version: schema.devicePackage.version })
		.from(schema.devicePackage)
		.where(eq(schema.devicePackage.deviceId, deviceId))
		.orderBy(asc(schema.devicePackage.name))
		.limit(1000);

	const upgradable = await db
		.select({
			name: schema.deviceUpgradable.name,
			current: schema.deviceUpgradable.current,
			candidate: schema.deviceUpgradable.candidate
		})
		.from(schema.deviceUpgradable)
		.where(eq(schema.deviceUpgradable.deviceId, deviceId))
		.orderBy(asc(schema.deviceUpgradable.name));

	const [shot] = await db
		.select({
			id: schema.command.id,
			result: schema.command.result,
			finishedAt: schema.command.finishedAt
		})
		.from(schema.command)
		.where(
			and(
				eq(schema.command.deviceId, deviceId),
				eq(schema.command.kind, 'screenshot'),
				eq(schema.command.status, 'succeeded')
			)
		)
		.orderBy(desc(schema.command.finishedAt))
		.limit(1);

	const png =
		shot && shot.result && typeof shot.result === 'object'
			? (shot.result as { pngBase64?: string }).pngBase64
			: undefined;

	const [rooms, groupOptions] = await Promise.all([
		db
			.select({
				id: schema.room.id,
				schoolId: schema.room.schoolId,
				name: schema.room.name,
				block: schema.room.block,
				floor: schema.room.floor
			})
			.from(schema.room)
			.where(eq(schema.room.schoolId, device.schoolId))
			.orderBy(asc(schema.room.block), asc(schema.room.floor), asc(schema.room.name)),
		db
			.select({
				id: schema.deviceGroup.id,
				name: schema.deviceGroup.name,
				schoolId: schema.deviceGroup.schoolId
			})
			.from(schema.deviceGroup)
			.where(
				or(isNull(schema.deviceGroup.schoolId), eq(schema.deviceGroup.schoolId, device.schoolId))
			)
			.orderBy(asc(schema.deviceGroup.name))
	]);

	return {
		device,
		groups,
		counts: {
			openAlerts: Number(counts?.openAlerts ?? 0),
			pendingCommands: Number(counts?.pendingCommands ?? 0)
		},
		metrics,
		alerts,
		commands,
		events,
		packages,
		upgradable,
		latestScreenshot: png
			? { commandId: shot!.id, pngBase64: png, finishedAt: shot!.finishedAt }
			: null,
		options: { rooms, groups: groupOptions },
		can: {
			command: can(scope, 'command', device.schoolId) && !device.revokedAt,
			remote: can(scope, 'remote', device.schoolId) && !device.revokedAt,
			terminal: can(scope, 'terminal', device.schoolId) && !device.revokedAt,
			manage: can(scope, 'manage_school', device.schoolId) && !device.revokedAt,
			ackAlerts: can(scope, 'command', device.schoolId) && !device.revokedAt
		}
	};
}

async function listAlerts(scope: Scope, url: URL) {
	const tab = url.searchParams.get('tab') === 'history' ? 'history' : 'active';
	const severity = url.searchParams.get('severity') ?? '';
	const school = url.searchParams.get('school') ?? '';
	const rule = url.searchParams.get('rule') ?? '';
	const page = pageParam(url);

	const base = and(
		schoolWhere(scope, schema.device.schoolId),
		severity ? eq(schema.alert.severity, severity) : undefined,
		school && UUID.test(school) ? eq(schema.device.schoolId, school) : undefined,
		rule && UUID.test(rule) ? eq(schema.alert.ruleId, rule) : undefined
	);
	const where =
		tab === 'history'
			? and(
					base,
					eq(schema.alert.status, 'resolved'),
					gte(schema.alert.resolvedAt, new Date(Date.now() - 7 * 24 * 3600_000))
				)
			: and(base, inArray(schema.alert.status, ['open', 'acknowledged']));

	const [total] = await db
		.select({ n: count() })
		.from(schema.alert)
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.where(where);

	const items = await db
		.select({
			id: schema.alert.id,
			ruleId: schema.alert.ruleId,
			ruleName: schema.alertRule.name,
			severity: schema.alert.severity,
			message: schema.alert.message,
			status: schema.alert.status,
			openedAt: schema.alert.openedAt,
			acknowledgedAt: schema.alert.acknowledgedAt,
			acknowledgedBy: schema.alert.acknowledgedBy,
			resolvedAt: schema.alert.resolvedAt,
			deviceId: schema.device.id,
			deviceName: schema.device.name,
			schoolName: schema.school.name,
			roomName: schema.room.name
		})
		.from(schema.alert)
		.innerJoin(schema.alertRule, eq(schema.alertRule.id, schema.alert.ruleId))
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.leftJoin(schema.room, eq(schema.room.id, schema.device.roomId))
		.where(where)
		.orderBy(tab === 'history' ? desc(schema.alert.resolvedAt) : desc(schema.alert.openedAt))
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);

	const [counts] = await db
		.select({
			open: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open')`,
			critical: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'critical')`,
			warning: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'warning')`,
			info: dsql<number>`count(*) filter (where ${schema.alert.status} = 'open' and ${schema.alert.severity} = 'info')`,
			acknowledged: dsql<number>`count(*) filter (where ${schema.alert.status} = 'acknowledged')`,
			resolved: dsql<number>`count(*) filter (where ${schema.alert.status} = 'resolved' and ${schema.alert.resolvedAt} > now() - interval '7 days')`
		})
		.from(schema.alert)
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.where(schoolWhere(scope, schema.device.schoolId));

	const rules = await db
		.select({ id: schema.alertRule.id, name: schema.alertRule.name })
		.from(schema.alertRule)
		.where(
			scope.schoolIds
				? or(isNull(schema.alertRule.schoolId), schoolWhere(scope, schema.alertRule.schoolId))
				: undefined
		)
		.orderBy(asc(schema.alertRule.name));

	return {
		items,
		total: Number(total?.n ?? 0),
		page,
		pageSize: PAGE_SIZE,
		counts: {
			open: Number(counts?.open ?? 0),
			critical: Number(counts?.critical ?? 0),
			warning: Number(counts?.warning ?? 0),
			info: Number(counts?.info ?? 0),
			acknowledged: Number(counts?.acknowledged ?? 0),
			resolved: Number(counts?.resolved ?? 0)
		},
		rules
	};
}

async function acknowledgeAlerts(scope: Scope, req: Request) {
	const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
	const ids = Array.isArray(body?.ids)
		? [
				...new Set(body.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)))
			].slice(0, 500)
		: [];
	if (ids.length === 0) throw new HttpError(400, 'ids required');

	const rows = await db
		.select({
			id: schema.alert.id,
			deviceId: schema.alert.deviceId,
			schoolId: schema.device.schoolId,
			severity: schema.alert.severity
		})
		.from(schema.alert)
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.where(
			and(
				inArray(schema.alert.id, ids),
				eq(schema.alert.status, 'open'),
				schoolWhere(scope, schema.device.schoolId)
			)
		);
	if (rows.length === 0) return { count: 0 };

	await db
		.update(schema.alert)
		.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
		.where(
			and(
				inArray(
					schema.alert.id,
					rows.map((r) => r.id)
				),
				eq(schema.alert.status, 'open')
			)
		);

	const ip = clientIp(req);
	await Promise.all(
		rows.map(async (r) => {
			await audit(
				scope,
				ip,
				'alert.acknowledge',
				{ type: 'alert', id: r.id },
				{ deviceId: r.deviceId }
			);
			await publishEvent({
				type: 'alert',
				alertId: r.id,
				deviceId: r.deviceId,
				schoolId: r.schoolId,
				status: 'acknowledged',
				severity: r.severity
			});
		})
	);
	return { count: rows.length };
}

async function deleteAlerts(scope: Scope, req: Request) {
	const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
	const ids = Array.isArray(body?.ids)
		? [
				...new Set(body.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)))
			].slice(0, 500)
		: [];
	if (ids.length === 0) throw new HttpError(400, 'ids required');

	const rows = await db
		.select({
			id: schema.alert.id,
			deviceId: schema.alert.deviceId,
			schoolId: schema.device.schoolId,
			severity: schema.alert.severity,
			status: schema.alert.status
		})
		.from(schema.alert)
		.innerJoin(schema.device, eq(schema.device.id, schema.alert.deviceId))
		.where(and(inArray(schema.alert.id, ids), schoolWhere(scope, schema.device.schoolId)));
	if (rows.length === 0) return { count: 0 };

	await db.delete(schema.alert).where(
		inArray(
			schema.alert.id,
			rows.map((r) => r.id)
		)
	);
	const ip = clientIp(req);
	await Promise.all(
		rows.map(async (r) => {
			await audit(
				scope,
				ip,
				'alert.delete',
				{ type: 'alert', id: r.id },
				{
					deviceId: r.deviceId,
					severity: r.severity,
					status: r.status
				}
			);
			await publishEvent({
				type: 'alert',
				alertId: r.id,
				deviceId: r.deviceId,
				schoolId: r.schoolId,
				status: 'deleted',
				severity: r.severity
			});
		})
	);
	return { count: rows.length };
}

async function commandOptions(scope: Scope) {
	const [scripts, releases] = await Promise.all([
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
			k !== 'set_power_schedule' && (!privilegedKinds.includes(k) || can(scope, 'manage_software'))
	) as CommandKind[];
	return { kinds, scripts, releases };
}

async function sendCommand(scope: Scope, req: Request) {
	const body = (await req.json().catch(() => null)) as {
		kind?: unknown;
		args?: unknown;
		target?: unknown;
		name?: unknown;
	} | null;
	const kind = typeof body?.kind === 'string' ? (body.kind as CommandKind) : null;
	if (!kind || !commandKinds.includes(kind)) throw new HttpError(400, 'invalid kind');
	if (kind === 'set_power_schedule') throw new HttpError(400, 'invalid kind');
	if (privilegedKinds.includes(kind) && !can(scope, 'manage_software')) {
		throw new HttpError(403, 'Forbidden');
	}
	const args =
		body?.args && typeof body.args === 'object' && !Array.isArray(body.args)
			? (body.args as Record<string, unknown>)
			: {};
	const targetRaw =
		body?.target && typeof body.target === 'object' && !Array.isArray(body.target)
			? (body.target as Record<string, unknown>)
			: {};
	const target: JobTarget = {
		schoolIds: Array.isArray(targetRaw.schoolIds)
			? targetRaw.schoolIds.filter((x): x is string => typeof x === 'string' && UUID.test(x))
			: undefined,
		roomIds: Array.isArray(targetRaw.roomIds)
			? targetRaw.roomIds.filter((x): x is string => typeof x === 'string' && UUID.test(x))
			: undefined,
		groupIds: Array.isArray(targetRaw.groupIds)
			? targetRaw.groupIds.filter((x): x is string => typeof x === 'string' && UUID.test(x))
			: undefined,
		deviceIds: Array.isArray(targetRaw.deviceIds)
			? targetRaw.deviceIds.filter((x): x is string => typeof x === 'string' && UUID.test(x))
			: undefined
	};
	const result = await createCommands(scope, {
		kind,
		args,
		target,
		name: typeof body?.name === 'string' ? body.name : undefined
	});
	await audit(
		scope,
		clientIp(req),
		'command.create',
		result.jobId ? { type: 'job', id: result.jobId } : undefined,
		{
			kind,
			target,
			count: result.count
		}
	);
	return result;
}

async function jobsList(scope: Scope, url: URL) {
	const page = pageParam(url);
	const ids = await db
		.selectDistinct({ id: schema.job.id, createdAt: schema.job.createdAt })
		.from(schema.job)
		.innerJoin(schema.command, eq(schema.command.jobId, schema.job.id))
		.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
		.where(schoolWhere(scope, schema.device.schoolId))
		.orderBy(desc(schema.job.createdAt))
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);
	const jobIds = ids.map((j) => j.id);
	if (jobIds.length === 0) return { items: [], page, pageSize: PAGE_SIZE };

	const rows = await db.select().from(schema.job).where(inArray(schema.job.id, jobIds));
	const counts = await db
		.select({
			jobId: schema.command.jobId,
			total: count(),
			succeeded: dsql<number>`count(*) filter (where ${schema.command.status} = 'succeeded')`,
			failed: dsql<number>`count(*) filter (where ${schema.command.status} = 'failed')`,
			pending: dsql<number>`count(*) filter (where ${schema.command.status} in ('queued','sent'))`
		})
		.from(schema.command)
		.where(inArray(schema.command.jobId, jobIds))
		.groupBy(schema.command.jobId);
	const byJob = new Map(counts.map((c) => [c.jobId, c]));
	return {
		items: rows
			.map((j) => {
				const c = byJob.get(j.id);
				return {
					...j,
					total: Number(c?.total ?? 0),
					succeeded: Number(c?.succeeded ?? 0),
					failed: Number(c?.failed ?? 0),
					pending: Number(c?.pending ?? 0)
				};
			})
			.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)),
		page,
		pageSize: PAGE_SIZE
	};
}

async function jobDetail(scope: Scope, jobId: string) {
	const commands = await db
		.select({
			id: schema.command.id,
			deviceId: schema.device.id,
			deviceName: schema.device.name,
			schoolName: schema.school.name,
			status: schema.command.status,
			progress: schema.command.progress,
			progressMessage: schema.command.progressMessage,
			result: schema.command.result,
			output: dsql<string | null>`left(${schema.command.result}->>'output', 4000)`,
			error: dsql<string | null>`${schema.command.result}->>'error'`,
			createdAt: schema.command.createdAt,
			finishedAt: schema.command.finishedAt
		})
		.from(schema.command)
		.innerJoin(schema.device, eq(schema.device.id, schema.command.deviceId))
		.innerJoin(schema.school, eq(schema.school.id, schema.device.schoolId))
		.where(and(eq(schema.command.jobId, jobId), schoolWhere(scope, schema.device.schoolId)))
		.orderBy(asc(schema.device.name));
	if (commands.length === 0) throw new HttpError(404, 'Not found');
	const [job] = await db.select().from(schema.job).where(eq(schema.job.id, jobId));
	if (!job) throw new HttpError(404, 'Not found');
	return { job, commands };
}

function scheduleOf(row: {
	frequency: 'daily' | 'weekly' | 'monthly';
	time: string;
	weekday: number | null;
	dayOfMonth: number | null;
	timezone: string;
}): AutomationSchedule {
	return {
		frequency: row.frequency,
		time: row.time,
		weekday: row.weekday,
		dayOfMonth: row.dayOfMonth,
		timezone: row.timezone
	};
}

async function automationsList(scope: Scope) {
	const rows = await db
		.select()
		.from(schema.automation)
		.where(schoolWhere(scope, schema.automation.schoolId))
		.orderBy(asc(schema.automation.nextRunAt));
	const schools = new Map(
		(await db.select({ id: schema.school.id, name: schema.school.name }).from(schema.school)).map(
			(s) => [s.id, s.name]
		)
	);
	const groups = new Map(
		(
			await db
				.select({ id: schema.deviceGroup.id, name: schema.deviceGroup.name })
				.from(schema.deviceGroup)
		).map((g) => [g.id, g.name])
	);
	return rows.map((row) => {
		const groupId = row.target.groupIds?.length === 1 ? row.target.groupIds[0] : null;
		const schoolId = row.target.schoolIds?.length === 1 ? row.target.schoolIds[0] : null;
		return {
			id: row.id,
			name: row.name,
			kind: row.kind,
			args: row.args,
			target: row.target,
			targetKind: groupId ? 'group' : schoolId ? 'school' : 'all',
			targetName: groupId
				? (groups.get(groupId) ?? null)
				: schoolId
					? (schools.get(schoolId) ?? null)
					: null,
			frequency: row.frequency,
			time: row.time,
			weekday: row.weekday,
			dayOfMonth: row.dayOfMonth,
			timezone: row.timezone,
			enabled: row.enabled,
			nextRunAt: row.nextRunAt,
			lastRunAt: row.lastRunAt,
			lastJobId: row.lastJobId,
			lastError: row.lastError,
			manageable: can(scope, 'manage_alerts', row.schoolId)
		};
	});
}

async function toggleAutomation(scope: Scope, automationId: string, req: Request) {
	const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null;
	const [row] = await db
		.select()
		.from(schema.automation)
		.where(eq(schema.automation.id, automationId));
	if (!row) throw new HttpError(404, 'Not found');
	if (!can(scope, 'manage_alerts', row.schoolId)) throw new HttpError(403, 'Forbidden');
	const enabled = body?.enabled === true;
	await db
		.update(schema.automation)
		.set({
			enabled,
			nextRunAt: enabled ? nextRun(scheduleOf(row)) : row.nextRunAt
		})
		.where(eq(schema.automation.id, automationId));
	await audit(
		scope,
		clientIp(req),
		enabled ? 'automation.enable' : 'automation.disable',
		{ type: 'automation', id: automationId },
		{ name: row.name }
	);
	return { id: automationId, enabled };
}

async function schedulesList(scope: Scope) {
	const rows = await db
		.select()
		.from(schema.powerScheduleTable)
		.orderBy(asc(schema.powerScheduleTable.name));
	const schools = new Map(
		(await db.select({ id: schema.school.id, name: schema.school.name }).from(schema.school)).map(
			(s) => [s.id, s.name]
		)
	);
	const groups = new Map(
		(
			await db
				.select({
					id: schema.deviceGroup.id,
					name: schema.deviceGroup.name,
					schoolId: schema.deviceGroup.schoolId
				})
				.from(schema.deviceGroup)
		).map((g) => [g.id, g])
	);
	return rows
		.filter((r) => {
			if (scope.schoolIds === null) return true;
			const owner = r.groupId ? groups.get(r.groupId)?.schoolId : r.schoolId;
			return owner === null || owner === undefined ? false : scope.schoolIds.includes(owner);
		})
		.map((r) => {
			const tier = r.groupId ? 'group' : r.schoolId ? 'school' : 'global';
			const owner = r.groupId ? (groups.get(r.groupId)?.schoolId ?? null) : r.schoolId;
			return {
				id: r.id,
				name: r.name,
				tier,
				schoolId: r.schoolId,
				groupId: r.groupId,
				targetName:
					tier === 'group'
						? (groups.get(r.groupId!)?.name ?? null)
						: tier === 'school'
							? (schools.get(r.schoolId!) ?? null)
							: null,
				schedule: r.schedule,
				enabled: r.enabled,
				createdAt: r.createdAt,
				manageable: can(scope, 'manage_alerts', owner)
			};
		});
}

async function toggleSchedule(scope: Scope, scheduleId: string, req: Request) {
	const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null;
	const [row] = await db
		.select()
		.from(schema.powerScheduleTable)
		.where(eq(schema.powerScheduleTable.id, scheduleId));
	if (!row) throw new HttpError(404, 'Not found');
	const [group] = row.groupId
		? await db
				.select({ schoolId: schema.deviceGroup.schoolId })
				.from(schema.deviceGroup)
				.where(eq(schema.deviceGroup.id, row.groupId))
		: [undefined];
	const owner = row.groupId ? (group?.schoolId ?? null) : row.schoolId;
	if (!can(scope, 'manage_alerts', owner)) throw new HttpError(403, 'Forbidden');
	const enabled = body?.enabled === true;
	await db
		.update(schema.powerScheduleTable)
		.set({ enabled, schedule: { ...row.schedule, enabled } })
		.where(eq(schema.powerScheduleTable.id, scheduleId));
	await audit(
		scope,
		clientIp(req),
		enabled ? 'power_schedule.enable' : 'power_schedule.disable',
		{ type: 'power_schedule', id: scheduleId },
		{ name: row.name }
	);
	try {
		await control({ type: 'config' });
	} catch {
		// best effort
	}
	return { id: scheduleId, enabled };
}

async function schoolsList(scope: Scope) {
	const schools = await db
		.select()
		.from(schema.school)
		.where(schoolWhere(scope, schema.school.id))
		.orderBy(asc(schema.school.name));
	const ids = schools.map((s) => s.id);
	const rooms = ids.length
		? await db
				.select()
				.from(schema.room)
				.where(inArray(schema.room.schoolId, ids))
				.orderBy(asc(schema.room.name))
		: [];
	const groups = await db
		.select()
		.from(schema.deviceGroup)
		.where(
			scope.schoolIds === null
				? undefined
				: or(
						isNull(schema.deviceGroup.schoolId),
						inArray(
							schema.deviceGroup.schoolId,
							scope.schoolIds.length ? scope.schoolIds : ['00000000-0000-0000-0000-000000000000']
						)
					)
		)
		.orderBy(asc(schema.deviceGroup.name));
	const counts = ids.length
		? await db
				.select({
					schoolId: schema.device.schoolId,
					total: count(),
					online: dsql<number>`count(*) filter (where ${schema.device.status} = 'online')`
				})
				.from(schema.device)
				.where(and(isNull(schema.device.revokedAt), inArray(schema.device.schoolId, ids)))
				.groupBy(schema.device.schoolId)
		: [];
	const bySchool = new Map(counts.map((c) => [c.schoolId, c]));
	return {
		schools: schools.map((s) => ({
			...s,
			devices: Number(bySchool.get(s.id)?.total ?? 0),
			online: Number(bySchool.get(s.id)?.online ?? 0),
			rooms: rooms.filter((r) => r.schoolId === s.id),
			groups: groups.filter((g) => g.schoolId === s.id)
		}))
	};
}

async function softwareList(scope: Scope) {
	const policies = await db
		.select()
		.from(schema.packagePolicy)
		.where(schoolWhere(scope, schema.packagePolicy.schoolId))
		.orderBy(asc(schema.packagePolicy.name));
	const [upgradable] = await db
		.select({ n: dsql<number>`count(*)::int` })
		.from(schema.deviceUpgradable)
		.innerJoin(schema.device, eq(schema.device.id, schema.deviceUpgradable.deviceId))
		.where(deviceWhere(scope));
	const [packages] = await db
		.select({ n: dsql<number>`count(distinct ${schema.devicePackage.name})::int` })
		.from(schema.devicePackage)
		.innerJoin(schema.device, eq(schema.device.id, schema.devicePackage.deviceId))
		.where(deviceWhere(scope));
	return { policies, upgradable: Number(upgradable?.n ?? 0), packages: Number(packages?.n ?? 0) };
}

function scriptSigned(row: { body: string; sha256: string; signature: string }) {
	return (
		sha256Hex(row.body) === row.sha256 &&
		verifyEd25519(secrets.signer.publicKeyBase64, row.sha256, row.signature)
	);
}

async function scriptsList(scope: Scope) {
	if (!can(scope, 'manage_scripts') && !can(scope, 'manage_software'))
		throw new HttpError(403, 'Forbidden');
	const visible =
		scope.schoolIds === null
			? undefined
			: or(isNull(schema.script.schoolId), inArray(schema.script.schoolId, scope.schoolIds));
	const rows = await db
		.select({
			id: schema.script.id,
			schoolId: schema.script.schoolId,
			schoolName: schema.school.name,
			name: schema.script.name,
			description: schema.script.description,
			interpreter: schema.script.interpreter,
			version: schema.script.version,
			timeoutSec: schema.script.timeoutSec,
			body: schema.script.body,
			sha256: schema.script.sha256,
			signature: schema.script.signature,
			updatedAt: schema.script.updatedAt,
			updatedBy: schema.script.updatedBy
		})
		.from(schema.script)
		.leftJoin(schema.school, eq(schema.school.id, schema.script.schoolId))
		.where(visible)
		.orderBy(asc(schema.script.name));
	return rows.map(({ body, sha256, signature, ...row }) => ({
		...row,
		lines: body.split('\n').length - (body.endsWith('\n') ? 1 : 0),
		signed: scriptSigned({ body, sha256, signature }),
		canEdit:
			scope.role === 'superadmin' ||
			(row.schoolId !== null && !!scope.schoolIds?.includes(row.schoolId))
	}));
}

async function scriptDetail(scope: Scope, scriptId: string) {
	if (!can(scope, 'manage_scripts') && !can(scope, 'manage_software'))
		throw new HttpError(403, 'Forbidden');
	const [row] = await db.select().from(schema.script).where(eq(schema.script.id, scriptId));
	if (!row) throw new HttpError(404, 'Not found');
	if (
		scope.schoolIds !== null &&
		row.schoolId !== null &&
		!scope.schoolIds.includes(row.schoolId)
	) {
		throw new HttpError(404, 'Not found');
	}
	return {
		...row,
		signed: scriptSigned(row),
		canEdit:
			scope.role === 'superadmin' ||
			(row.schoolId !== null && !!scope.schoolIds?.includes(row.schoolId))
	};
}

async function auditList(scope: Scope, url: URL) {
	const page = pageParam(url);
	const [total] = await db.select({ n: count() }).from(schema.auditLog);
	const items = await db
		.select()
		.from(schema.auditLog)
		.orderBy(desc(schema.auditLog.ts))
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);
	return { items, total: Number(total?.n ?? 0), page, pageSize: PAGE_SIZE };
}

async function usersList() {
	const rows = await db
		.select({
			id: schema.user.id,
			name: schema.user.name,
			email: schema.user.email,
			role: schema.user.role,
			locale: schema.user.locale,
			createdAt: schema.user.createdAt
		})
		.from(schema.user)
		.orderBy(asc(schema.user.name));
	const schools = await db.select().from(schema.userSchool);
	return rows.map((u) => ({
		...u,
		schoolIds: schools.filter((s) => s.userId === u.id).map((s) => s.schoolId)
	}));
}

async function remoteTicket(scope: Scope, deviceId: string, req: Request) {
	const device = await loadDevice(scope, deviceId);
	if (device.status !== 'online') throw new HttpError(409, 'offline');
	if (!device.capabilities.includes('vnc')) throw new HttpError(409, 'no_vnc');
	const body = (await req.json().catch(() => null)) as {
		viewOnly?: unknown;
		scale?: unknown;
		depth?: unknown;
	} | null;
	const viewOnly = body?.viewOnly === true;
	const scale =
		typeof body?.scale === 'string' && /^\d{1,5}x\d{1,5}$/.test(body.scale)
			? body.scale
			: undefined;
	const depth = body?.depth === 16 ? 16 : undefined;
	const sessionId = crypto.randomUUID();
	await db.insert(schema.remoteSession).values({
		id: sessionId,
		deviceId: device.id,
		userId: scope.userId,
		kind: 'vnc',
		viewOnly
	});
	const ticket = signTicket(
		{
			sessionId,
			deviceId: device.id,
			userId: scope.userId,
			viewOnly,
			kind: 'vnc',
			scale,
			depth,
			exp: Date.now() + 60_000
		},
		secrets.tunnelSecret
	);
	await audit(
		scope,
		clientIp(req),
		'remote.start',
		{ type: 'device', id: device.id },
		{ sessionId, viewOnly }
	);
	return {
		sessionId,
		viewOnly,
		url: `${env.devTunnel ?? env.gateway}/tunnel?kind=vnc&ticket=${encodeURIComponent(ticket)}`,
		webUrl: `${env.webOrigin}/devices/${device.id}?tab=remote`
	};
}

async function terminalTicket(scope: Scope, deviceId: string, req: Request) {
	const device = await loadDevice(scope, deviceId);
	if (device.status !== 'online') throw new HttpError(409, 'offline');
	if (!device.capabilities.includes('pty')) throw new HttpError(409, 'no_pty');
	const body = (await req.json().catch(() => null)) as { cols?: unknown; rows?: unknown } | null;
	const cols =
		typeof body?.cols === 'number' && body.cols > 0 && body.cols <= 1000
			? Math.floor(body.cols)
			: 80;
	const rows =
		typeof body?.rows === 'number' && body.rows > 0 && body.rows <= 1000
			? Math.floor(body.rows)
			: 24;
	const sessionId = crypto.randomUUID();
	await db.insert(schema.remoteSession).values({
		id: sessionId,
		deviceId: device.id,
		userId: scope.userId,
		kind: 'pty',
		viewOnly: false
	});
	const ticket = signTicket(
		{
			sessionId,
			deviceId: device.id,
			userId: scope.userId,
			viewOnly: false,
			kind: 'pty',
			cols,
			rows,
			exp: Date.now() + 60_000
		},
		secrets.tunnelSecret
	);
	await audit(
		scope,
		clientIp(req),
		'terminal.start',
		{ type: 'device', id: device.id },
		{ sessionId }
	);
	return {
		sessionId,
		url: `${env.devTunnel ?? env.gateway}/tunnel?kind=pty&ticket=${encodeURIComponent(ticket)}`,
		webUrl: `${env.webOrigin}/devices/${device.id}?tab=terminal`
	};
}

async function stream(scope: Scope, req: Request) {
	const allowed = scope.schoolIds ? new Set(scope.schoolIds) : null;
	const encoder = new TextEncoder();
	let cleanup = () => {};
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (chunk: string) => {
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					cleanup();
				}
			};
			const off = await subscribe((e) => {
				if (allowed) {
					const school = schoolOf(e);
					if (!school || !allowed.has(school)) return;
				}
				send(`data: ${JSON.stringify(e)}\n\n`);
			});
			const ping = setInterval(() => send(': ping\n\n'), 25_000);
			cleanup = () => {
				clearInterval(ping);
				off();
			};
			req.signal.addEventListener('abort', cleanup);
			send('retry: 3000\n\n');
		},
		cancel() {
			cleanup();
		}
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no',
			...CORS
		}
	});
}

async function route(req: Request): Promise<Response> {
	const url = new URL(req.url);
	const path = url.pathname.replace(/\/$/, '') || '/';

	if (path.startsWith('/api/auth/')) return withCors(await auth.handler(req));
	if (path === '/health') return json({ ok: true });

	if (path === '/api/v1/login' && req.method === 'POST') {
		const body = (await req.json().catch(() => null)) as {
			email?: unknown;
			password?: unknown;
		} | null;
		if (typeof body?.email !== 'string' || typeof body?.password !== 'string') {
			throw new HttpError(400, 'email and password required');
		}
		const res = await auth.api.signInEmail({
			body: { email: body.email, password: body.password },
			headers: req.headers,
			asResponse: true
		});
		const token = res.headers.get('set-auth-token');
		const payload = await res.json().catch(() => null);
		if (!res.ok) return json({ error: 'invalid credentials', detail: payload }, res.status);
		return json({ token, user: (payload as { user?: unknown } | null)?.user ?? null }, 200);
	}

	const scope = await requireScope(req);

	if (path === '/api/v1/me') {
		const session = await auth.api.getSession({ headers: req.headers });
		const user = session?.user as (typeof session)['user'] & { role?: unknown; locale?: string };
		const schools = await db
			.select({ id: schema.school.id, name: schema.school.name, city: schema.school.city })
			.from(schema.school)
			.where(schoolWhere(scope, schema.school.id))
			.orderBy(asc(schema.school.name));
		return json({
			user: {
				id: scope.userId,
				name: scope.name,
				email: scope.email,
				role: scope.role,
				locale: user?.locale ?? 'tr'
			},
			permissions: permissions(scope),
			schools,
			canManageGlobal: scope.schoolIds === null,
			webOrigin: env.webOrigin,
			gateway: env.gateway
		});
	}

	if (path === '/api/v1/overview') return json(await dashboard(scope));

	if (path === '/api/v1/devices' && req.method === 'GET')
		return json(await listDevices(scope, url));

	const deviceMatch = path.match(/^\/api\/v1\/devices\/([^/]+)$/);
	if (deviceMatch && req.method === 'GET') {
		return json(await deviceDetail(scope, id(deviceMatch[1]), url));
	}

	const remoteMatch = path.match(/^\/api\/v1\/devices\/([^/]+)\/remote$/);
	if (remoteMatch && req.method === 'POST') {
		if (!can(scope, 'remote')) throw new HttpError(403, 'Forbidden');
		return json(await remoteTicket(scope, id(remoteMatch[1]), req));
	}

	const terminalMatch = path.match(/^\/api\/v1\/devices\/([^/]+)\/terminal$/);
	if (terminalMatch && req.method === 'POST') {
		if (!can(scope, 'terminal')) throw new HttpError(403, 'Forbidden');
		return json(await terminalTicket(scope, id(terminalMatch[1]), req));
	}

	const commandResultMatch = path.match(/^\/api\/v1\/devices\/([^/]+)\/commands\/([^/]+)$/);
	if (commandResultMatch && req.method === 'GET') {
		const device = await loadDevice(scope, id(commandResultMatch[1]));
		const [row] = await db
			.select()
			.from(schema.command)
			.where(
				and(
					eq(schema.command.id, id(commandResultMatch[2])),
					eq(schema.command.deviceId, device.id)
				)
			);
		if (!row) throw new HttpError(404, 'Not found');
		return json(row);
	}

	if (path === '/api/v1/alerts' && req.method === 'GET') return json(await listAlerts(scope, url));
	if (path === '/api/v1/alerts/ack' && req.method === 'POST') {
		if (!can(scope, 'command')) throw new HttpError(403, 'Forbidden');
		return json(await acknowledgeAlerts(scope, req));
	}
	if (path === '/api/v1/alerts/delete' && req.method === 'POST') {
		if (!can(scope, 'manage_alerts')) throw new HttpError(403, 'Forbidden');
		return json(await deleteAlerts(scope, req));
	}

	if (path === '/api/v1/commands/options' && req.method === 'GET') {
		if (!can(scope, 'command')) throw new HttpError(403, 'Forbidden');
		return json(await commandOptions(scope));
	}
	if (path === '/api/v1/commands' && req.method === 'POST') {
		if (!can(scope, 'command')) throw new HttpError(403, 'Forbidden');
		return json(await sendCommand(scope, req));
	}

	if (path === '/api/v1/jobs' && req.method === 'GET') return json(await jobsList(scope, url));
	const jobMatch = path.match(/^\/api\/v1\/jobs\/([^/]+)$/);
	if (jobMatch && req.method === 'GET') return json(await jobDetail(scope, id(jobMatch[1])));

	if (path === '/api/v1/automations' && req.method === 'GET') {
		if (!can(scope, 'manage_alerts')) throw new HttpError(403, 'Forbidden');
		return json(await automationsList(scope));
	}
	const automationToggle = path.match(/^\/api\/v1\/automations\/([^/]+)\/toggle$/);
	if (automationToggle && req.method === 'POST') {
		if (!can(scope, 'manage_alerts')) throw new HttpError(403, 'Forbidden');
		return json(await toggleAutomation(scope, id(automationToggle[1]), req));
	}

	if (path === '/api/v1/schedules' && req.method === 'GET') {
		if (!can(scope, 'manage_alerts')) throw new HttpError(403, 'Forbidden');
		return json(await schedulesList(scope));
	}
	const scheduleToggle = path.match(/^\/api\/v1\/schedules\/([^/]+)\/toggle$/);
	if (scheduleToggle && req.method === 'POST') {
		if (!can(scope, 'manage_alerts')) throw new HttpError(403, 'Forbidden');
		return json(await toggleSchedule(scope, id(scheduleToggle[1]), req));
	}

	if (path === '/api/v1/schools' && req.method === 'GET') return json(await schoolsList(scope));
	if (path === '/api/v1/software' && req.method === 'GET') return json(await softwareList(scope));
	if (path === '/api/v1/scripts' && req.method === 'GET') return json(await scriptsList(scope));
	const scriptMatch = path.match(/^\/api\/v1\/scripts\/([^/]+)$/);
	if (scriptMatch && req.method === 'GET')
		return json(await scriptDetail(scope, id(scriptMatch[1])));

	if (path === '/api/v1/audit' && req.method === 'GET') {
		if (!can(scope, 'audit')) throw new HttpError(403, 'Forbidden');
		return json(await auditList(scope, url));
	}
	if (path === '/api/v1/users' && req.method === 'GET') {
		if (!can(scope, 'manage_users')) throw new HttpError(403, 'Forbidden');
		return json(await usersList());
	}

	if (path === '/api/v1/stream' && req.method === 'GET') return stream(scope, req);

	const extra = await handleExtra(req, url, path, scope);
	if (extra) return withCors(extra);

	throw new HttpError(404, 'Not found');
}

const server = Bun.serve({
	port: env.port,
	hostname: env.host,
	async fetch(req) {
		if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
		try {
			return await route(req);
		} catch (err) {
			if (err instanceof HttpError) return json({ error: err.message }, err.status);
			if (err && typeof err === 'object' && 'status' in err) {
				const status = Number((err as { status?: number }).status);
				if (status >= 400 && status < 600) {
					return json(
						{ error: (err as { body?: { message?: string } }).body?.message ?? 'error' },
						status
					);
				}
			}
			console.error('mobile api error', err);
			return json({ error: 'internal error' }, 500);
		}
	}
});

console.log(`Tebeşir mobile API listening on http://${server.hostname}:${server.port}`);
console.log(
	`web: ${env.webOrigin} · gateway: ${env.gateway}${env.devTunnel ? ` · mock tunnel: ${env.devTunnel}` : ''}`
);
