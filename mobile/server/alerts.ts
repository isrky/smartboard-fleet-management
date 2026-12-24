// Alerts, alert rules and notification channels (web: /alerts).
import {
	and,
	asc,
	count,
	desc,
	eq,
	gte,
	inArray,
	isNull,
	or,
	sql as dsql,
	type SQL
} from 'drizzle-orm';
import { alertKindList, kindMeta } from '../../src/lib/components/alerts/rule-kinds';
import {
	parseChannelForm,
	parseRuleForm,
	readChannelConfig
} from '../../src/lib/server/alerts/forms';
import { testNotice } from '../../src/lib/server/core/notify';
import { severities, type Severity } from '../../src/lib/server/db/schema/fleet';
import { notifier } from './commands';
import {
	audit,
	canManageFor,
	canSee,
	db,
	publishEvent,
	requireManageFor,
	schema,
	type Scope
} from './context';
import { env } from './env';
import { bool, fail, failForm, schoolWhere, toForm, uuidList, uuidOrNull } from './http';
import { alertMessage, PAGE_SIZE, pageParam, schoolOptions } from './queries';
import { route, type Ctx, type Route } from './router';

const { alert, alertRule, device, notificationChannel, room, school, user } = schema;
const HISTORY_DAYS = 7;
const num = (expr: SQL) => dsql<number>`${expr}`.mapWith(Number);

/** Organisation-wide rules plus those of the caller's schools. */
const visibleRules = (scope: Scope) =>
	scope.schoolIds
		? or(isNull(alertRule.schoolId), schoolWhere(scope, alertRule.schoolId))
		: undefined;

async function list({ scope, url }: Ctx) {
	const history = url.searchParams.get('tab') === 'history';
	const severity = url.searchParams.get('severity') as Severity | null;
	const status = url.searchParams.get('status');
	const schoolId = uuidOrNull(url.searchParams.get('school'));
	const ruleId = uuidOrNull(url.searchParams.get('rule'));
	const page = pageParam(url);
	const recent = gte(alert.resolvedAt, dsql`now() - ${`${HISTORY_DAYS} days`}::interval`);
	const where = and(
		schoolWhere(scope, device.schoolId),
		severity && severities.includes(severity) ? eq(alert.severity, severity) : undefined,
		schoolId ? eq(device.schoolId, schoolId) : undefined,
		ruleId ? eq(alert.ruleId, ruleId) : undefined,
		history
			? and(eq(alert.status, 'resolved'), recent)
			: inArray(
					alert.status,
					status === 'open' || status === 'acknowledged' ? [status] : ['open', 'acknowledged']
				)
	);
	const openWith = (s: Severity) =>
		num(dsql`count(*) filter (where ${alert.status} = 'open' and ${alert.severity} = ${s})`);

	const [[total], items, [counts], rules] = await Promise.all([
		db
			.select({ n: count() })
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(where),
		db
			.select({
				id: alert.id,
				ruleId: alert.ruleId,
				ruleName: alertRule.name,
				severity: alert.severity,
				message: alertMessage,
				status: alert.status,
				openedAt: alert.openedAt,
				acknowledgedAt: alert.acknowledgedAt,
				acknowledgedBy: user.name,
				resolvedAt: alert.resolvedAt,
				deviceId: device.id,
				deviceName: device.name,
				schoolName: school.name,
				roomName: room.name
			})
			.from(alert)
			.innerJoin(alertRule, eq(alertRule.id, alert.ruleId))
			.innerJoin(device, eq(device.id, alert.deviceId))
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.leftJoin(user, eq(user.id, alert.acknowledgedBy))
			.where(where)
			.orderBy(history ? desc(alert.resolvedAt) : desc(alert.openedAt), desc(alert.id))
			.limit(PAGE_SIZE)
			.offset((page - 1) * PAGE_SIZE),
		db
			.select({
				open: num(dsql`count(*) filter (where ${alert.status} = 'open')`),
				critical: openWith('critical'),
				warning: openWith('warning'),
				info: openWith('info'),
				acknowledged: num(dsql`count(*) filter (where ${alert.status} = 'acknowledged')`),
				resolved: num(dsql`count(*) filter (where ${alert.status} = 'resolved' and ${recent})`)
			})
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(schoolWhere(scope, device.schoolId)),
		db
			.select({ id: alertRule.id, name: alertRule.name })
			.from(alertRule)
			.where(visibleRules(scope))
			.orderBy(asc(alertRule.name))
	]);
	return { items, total: total.n, page, pageSize: PAGE_SIZE, counts, rules };
}

async function acknowledge({ scope, ip, input }: Ctx) {
	const ids = uuidList(input.ids, 500);
	if (ids.length === 0) fail(400, 'ids_required');
	const inScope = db
		.select({ id: device.id })
		.from(device)
		.where(schoolWhere(scope, device.schoolId));
	const rows = await db
		.update(alert)
		.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
		.where(and(inArray(alert.id, ids), eq(alert.status, 'open'), inArray(alert.deviceId, inScope)))
		.returning({ id: alert.id, deviceId: alert.deviceId, severity: alert.severity });
	const schoolOfDevice = await schoolsOf(rows.map((r) => r.deviceId));
	for (const r of rows) {
		const schoolId = schoolOfDevice.get(r.deviceId)!;
		await audit(
			scope,
			ip,
			'alert.acknowledge',
			{ type: 'alert', id: r.id, schoolId },
			{ deviceId: r.deviceId }
		);
		await publishEvent({
			type: 'alert',
			alertId: r.id,
			deviceId: r.deviceId,
			schoolId,
			status: 'acknowledged',
			severity: r.severity
		});
	}
	return { count: rows.length };
}

async function schoolsOf(deviceIds: string[]) {
	if (!deviceIds.length) return new Map<string, string>();
	const rows = await db
		.select({ id: device.id, schoolId: device.schoolId })
		.from(device)
		.where(inArray(device.id, [...new Set(deviceIds)]));
	return new Map(rows.map((r) => [r.id, r.schoolId]));
}

async function remove({ scope, ip, input }: Ctx) {
	const ids = uuidList(input.ids, 500);
	if (ids.length === 0) fail(400, 'ids_required');
	const inScope = db
		.select({ id: device.id })
		.from(device)
		.where(schoolWhere(scope, device.schoolId));
	const rows = await db
		.delete(alert)
		.where(and(inArray(alert.id, ids), inArray(alert.deviceId, inScope)))
		.returning({
			id: alert.id,
			deviceId: alert.deviceId,
			severity: alert.severity,
			status: alert.status
		});
	const schoolOfDevice = await schoolsOf(rows.map((r) => r.deviceId));
	for (const r of rows) {
		// The alert row is gone, so the audit entry needs its school spelled out.
		const schoolId = schoolOfDevice.get(r.deviceId)!;
		await audit(
			scope,
			ip,
			'alert.delete',
			{ type: 'alert', id: r.id, schoolId },
			{ deviceId: r.deviceId, severity: r.severity, status: r.status }
		);
		await publishEvent({
			type: 'alert',
			alertId: r.id,
			deviceId: r.deviceId,
			schoolId,
			status: 'deleted',
			severity: r.severity
		});
	}
	return { count: rows.length };
}

// ---------------------------------------------------------------------------
// Rules

async function meta({ scope }: Ctx) {
	const [rules, channels, allRules, schools] = await Promise.all([
		db
			.select({
				id: alertRule.id,
				name: alertRule.name,
				kind: alertRule.kind,
				threshold: alertRule.threshold,
				durationMin: alertRule.durationMin,
				severity: alertRule.severity,
				schoolId: alertRule.schoolId,
				schoolName: school.name,
				channelIds: alertRule.channelIds,
				enabled: alertRule.enabled,
				createdAt: alertRule.createdAt,
				openCount: num(
					dsql`(select count(*) from ${alert} where ${alert.ruleId} = ${alertRule.id} and ${alert.status} <> 'resolved')`
				)
			})
			.from(alertRule)
			.leftJoin(school, eq(school.id, alertRule.schoolId))
			.where(visibleRules(scope))
			.orderBy(asc(alertRule.name)),
		db.select().from(notificationChannel).orderBy(asc(notificationChannel.name)),
		db.select({ schoolId: alertRule.schoolId, channelIds: alertRule.channelIds }).from(alertRule),
		schoolOptions(scope)
	]);
	// Channels used by a rule the caller may not manage are off-limits, their address included.
	const blocked = new Set(
		allRules.filter((r) => !canManageFor(scope, r.schoolId)).flatMap((r) => r.channelIds)
	);
	return {
		rules: rules.map((r) => ({ ...r, manageable: canManageFor(scope, r.schoolId) })),
		channels: channels.map((c) => ({
			id: c.id,
			name: c.name,
			kind: c.kind,
			enabled: c.enabled,
			config: blocked.has(c.id) ? null : readChannelConfig(c.kind, c.config),
			manageable: !blocked.has(c.id),
			usedBy: rules.filter((r) => r.channelIds.includes(c.id)).map((r) => r.name)
		})),
		kinds: alertKindList,
		/** Unit, bounds and defaults per kind, so the apps' forms follow the server's rules. */
		kindMeta,
		capabilities: notifier.notifyCapabilities(),
		canManageGlobal: canManageFor(scope, null),
		schools
	};
}

async function loadRule(scope: Scope, ruleId: string) {
	const [row] = await db.select().from(alertRule).where(eq(alertRule.id, ruleId));
	if (!row || !canSee(scope, row.schoolId)) return fail(404, 'not_found');
	requireManageFor(scope, row.schoolId);
	return row;
}

/** Channels referenced by rules the caller may not manage are off-limits. */
async function assertChannelManageable(scope: Scope, channelId: string) {
	if (!scope.schoolIds) return;
	const used = await db
		.select({ schoolId: alertRule.schoolId })
		.from(alertRule)
		.where(dsql`${channelId}::uuid = any(${alertRule.channelIds})`);
	if (used.some((r) => !canManageFor(scope, r.schoolId))) fail(403, 'forbidden');
}

async function saveRule({ scope, ip, input, p }: Ctx) {
	const parsed = parseRuleForm(toForm(input));
	if (!parsed.ok) return failForm('rule', parsed.errors);
	const value = parsed.value;
	if (!canManageFor(scope, value.schoolId)) fail(403, 'rule.schoolId');
	const existing = p.id ? await loadRule(scope, p.id) : null;

	const channelIds = [...new Set(value.channelIds)];
	if (channelIds.length) {
		const found = await db
			.select({ id: notificationChannel.id })
			.from(notificationChannel)
			.where(inArray(notificationChannel.id, channelIds));
		if (found.length !== channelIds.length) fail(400, 'rule.channelIds');
		for (const channelId of channelIds) await assertChannelManageable(scope, channelId);
	}

	if (existing) {
		await db.update(alertRule).set(value).where(eq(alertRule.id, existing.id));
		const { name, kind, threshold, durationMin, severity, schoolId, enabled } = existing;
		await audit(
			scope,
			ip,
			'alert_rule.update',
			{ type: 'alert_rule', id: existing.id },
			{
				before: {
					name,
					kind,
					threshold,
					durationMin,
					severity,
					schoolId,
					channelIds: existing.channelIds,
					enabled
				},
				after: value
			}
		);
		return { id: existing.id, created: false };
	}
	const [row] = await db.insert(alertRule).values(value).returning({ id: alertRule.id });
	await audit(scope, ip, 'alert_rule.create', { type: 'alert_rule', id: row.id }, value);
	return { id: row.id, created: true };
}

async function toggleRule({ scope, ip, input, p }: Ctx) {
	const row = await loadRule(scope, p.id);
	const enabled = bool(input.enabled);
	await db.update(alertRule).set({ enabled }).where(eq(alertRule.id, row.id));
	await audit(
		scope,
		ip,
		enabled ? 'alert_rule.enable' : 'alert_rule.disable',
		{ type: 'alert_rule', id: row.id },
		{ name: row.name }
	);
	return { id: row.id, enabled };
}

async function deleteRule({ scope, ip, p }: Ctx) {
	const row = await loadRule(scope, p.id);
	// Alerts cascade with the rule.
	await db.delete(alertRule).where(eq(alertRule.id, row.id));
	await audit(
		scope,
		ip,
		'alert_rule.delete',
		{ type: 'alert_rule', id: row.id, schoolId: row.schoolId },
		{ name: row.name, kind: row.kind }
	);
	return { id: row.id };
}

// ---------------------------------------------------------------------------
// Channels

async function loadChannel(scope: Scope, channelId: string) {
	await assertChannelManageable(scope, channelId);
	const [row] = await db
		.select()
		.from(notificationChannel)
		.where(eq(notificationChannel.id, channelId));
	return row ?? fail(404, 'not_found');
}

async function saveChannel({ scope, ip, input, p }: Ctx) {
	const existing = p.id ? await loadChannel(scope, p.id) : null;
	const to = Array.isArray(input.to) ? input.to.join(' ') : input.to;
	const parsed = parseChannelForm(toForm({ ...input, to }));
	if (!parsed.ok) return failForm('channel', parsed.errors);
	const { name, enabled, kind, config } = parsed.value;
	if (existing) {
		await db
			.update(notificationChannel)
			.set({ name, enabled, kind, config })
			.where(eq(notificationChannel.id, existing.id));
		await audit(
			scope,
			ip,
			'notification_channel.update',
			{ type: 'notification_channel', id: existing.id },
			{ name, kind, enabled }
		);
		return { id: existing.id, created: false };
	}
	const [row] = await db
		.insert(notificationChannel)
		.values({ name, enabled, kind, config })
		.returning({ id: notificationChannel.id });
	await audit(
		scope,
		ip,
		'notification_channel.create',
		{ type: 'notification_channel', id: row.id },
		{ name, kind }
	);
	return { id: row.id, created: true };
}

async function deleteChannel({ scope, ip, p }: Ctx) {
	const row = await loadChannel(scope, p.id);
	await db.transaction(async (tx) => {
		await tx
			.update(alertRule)
			.set({ channelIds: dsql`array_remove(${alertRule.channelIds}, ${row.id}::uuid)` })
			.where(dsql`${row.id}::uuid = any(${alertRule.channelIds})`);
		await tx.delete(notificationChannel).where(eq(notificationChannel.id, row.id));
	});
	await audit(
		scope,
		ip,
		'notification_channel.delete',
		{ type: 'notification_channel', id: row.id },
		{ name: row.name, kind: row.kind }
	);
	return { id: row.id };
}

async function testChannel({ scope, ip, p }: Ctx) {
	const row = await loadChannel(scope, p.id);
	const result = await notifier.sendTest(row, testNotice(row.name, scope.email, env.webOrigin));
	const error = result.ok ? undefined : result.error;
	await audit(
		scope,
		ip,
		'notification_channel.test',
		{ type: 'notification_channel', id: row.id },
		{ name: row.name, kind: row.kind, ok: result.ok, error }
	);
	if (error === 'smtp_missing' || error === 'telegram_missing') fail(409, error);
	if (error) fail(502, 'test_failed', error);
	return { ok: true };
}

export const alertRoutes: Route[] = [
	route('GET', '/api/v1/alerts', 'view', list),
	route('POST', '/api/v1/alerts/ack', 'command', acknowledge),
	route('POST', '/api/v1/alerts/delete', 'manage_alerts', remove),
	route('GET', '/api/v1/alerts/meta', 'manage_alerts', meta),
	route('POST', '/api/v1/alerts/rules', 'manage_alerts', saveRule),
	route('SAVE', '/api/v1/alerts/rules/:id', 'manage_alerts', saveRule),
	route('DELETE', '/api/v1/alerts/rules/:id', 'manage_alerts', deleteRule),
	route('POST', '/api/v1/alerts/rules/:id/toggle', 'manage_alerts', toggleRule),
	route('POST', '/api/v1/alerts/channels', 'manage_alerts', saveChannel),
	route('SAVE', '/api/v1/alerts/channels/:id', 'manage_alerts', saveChannel),
	route('DELETE', '/api/v1/alerts/channels/:id', 'manage_alerts', deleteChannel),
	route('POST', '/api/v1/alerts/channels/:id/test', 'manage_alerts', testChannel)
];
