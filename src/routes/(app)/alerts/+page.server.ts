import { error, fail } from '@sveltejs/kit';
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql as dsql } from 'drizzle-orm';
import { canManageFor, canSee } from '$lib/server/alerts/access';
import { parseChannelForm, parseRuleForm, readChannelConfig } from '$lib/server/alerts/forms';
import { notifyCapabilities, sendTest } from '$lib/server/alerts/notify';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { EVENTS_CHANNEL, type FleetEvent } from '$lib/server/core/bus';
import { db, sql } from '$lib/server/db';
import {
	alert,
	alertRule,
	device,
	notificationChannel,
	room,
	school,
	severities,
	user,
	type Severity
} from '$lib/server/db/schema';
import { authorize, can, schoolFilter, type Scope } from '$lib/server/rbac';
import type { Actions, PageServerLoad } from './$types';

const tabs = ['active', 'history', 'rules', 'channels'] as const;
type AlertsTab = (typeof tabs)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HISTORY_DAYS = 7;

function alertRows(scope: Scope, schoolId: string | null, resolved: boolean) {
	const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000);
	return db
		.select({
			id: alert.id,
			status: alert.status,
			severity: alert.severity,
			message: alert.message,
			openedAt: alert.openedAt,
			acknowledgedAt: alert.acknowledgedAt,
			acknowledgedBy: user.name,
			resolvedAt: alert.resolvedAt,
			ruleId: alertRule.id,
			ruleName: alertRule.name,
			ruleKind: alertRule.kind,
			deviceId: device.id,
			deviceName: device.name,
			deviceStatus: device.status,
			roomName: room.name,
			block: room.block,
			schoolId: school.id,
			schoolName: school.name
		})
		.from(alert)
		.innerJoin(alertRule, eq(alertRule.id, alert.ruleId))
		.innerJoin(device, eq(device.id, alert.deviceId))
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.leftJoin(user, eq(user.id, alert.acknowledgedBy))
		.where(
			and(
				resolved
					? and(eq(alert.status, 'resolved'), gte(alert.resolvedAt, since))
					: ne(alert.status, 'resolved'),
				schoolFilter(scope, device.schoolId),
				schoolId ? eq(device.schoolId, schoolId) : undefined
			)
		)
		.orderBy(resolved ? desc(alert.resolvedAt) : desc(alert.openedAt))
		.limit(resolved ? 500 : 1000);
}

type AlertRow = Awaited<ReturnType<typeof alertRows>>[number];

export const load: PageServerLoad = async ({ locals, cookies, url, depends }) => {
	depends('app:alerts');
	const scope = authorize(locals, 'view');

	const tabParam = url.searchParams.get('tab') as AlertsTab | null;
	const tab: AlertsTab = tabParam && tabs.includes(tabParam) ? tabParam : 'active';

	// School filter: explicit ?school=<id>|all, else the top-bar switcher.
	const schoolParam = url.searchParams.get('school');
	let schoolId: string | null = selectedSchoolId(cookies, scope);
	if (schoolParam === 'all') schoolId = null;
	else if (schoolParam && UUID.test(schoolParam) && canSee(scope, schoolParam))
		schoolId = schoolParam;

	const sevParam = url.searchParams.get('severity');
	const severity = severities.includes(sevParam as Severity) ? (sevParam as Severity) : null;
	const statusParam = url.searchParams.get('status');
	const status = statusParam === 'open' || statusParam === 'acknowledged' ? statusParam : null;
	const ruleParam = url.searchParams.get('rule');
	const ruleId = ruleParam && UUID.test(ruleParam) ? ruleParam : null;

	const [active, history, rules, channels] = await Promise.all([
		alertRows(scope, schoolId, false),
		alertRows(scope, schoolId, true),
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
				openCount:
					dsql<number>`(select count(*) from ${alert} a where a.rule_id = ${alertRule.id} and a.status <> 'resolved')`.mapWith(
						Number
					)
			})
			.from(alertRule)
			.leftJoin(school, eq(school.id, alertRule.schoolId))
			.where(
				scope.schoolIds
					? or(isNull(alertRule.schoolId), schoolFilter(scope, alertRule.schoolId))
					: undefined
			)
			.orderBy(asc(alertRule.name)),
		db.select().from(notificationChannel).orderBy(asc(notificationChannel.name))
	]);

	const matches = (r: AlertRow) =>
		(!severity || r.severity === severity) && (!ruleId || r.ruleId === ruleId);

	const manageAlerts = can(scope, 'manage_alerts');
	// A scoped admin must not see (or test) channels that belong to rules they cannot manage
	// (mirrors assertChannelManageable used by the save/delete actions).
	const blockedChannels = new Set<string>();
	if (manageAlerts && scope.schoolIds) {
		const allRules = await db
			.select({ schoolId: alertRule.schoolId, channelIds: alertRule.channelIds })
			.from(alertRule);
		for (const r of allRules) {
			if (canManageFor(scope, r.schoolId)) continue;
			for (const cid of r.channelIds) blockedChannels.add(cid);
		}
	}
	const channelRows = channels.map((c) => {
		const manageable = manageAlerts && !blockedChannels.has(c.id);
		return {
			id: c.id,
			name: c.name,
			kind: c.kind,
			enabled: c.enabled,
			createdAt: c.createdAt,
			manageable,
			// Recipients / webhook URLs are only shown to people who can edit them.
			config: manageable ? readChannelConfig(c.kind, c.config) : null,
			usedBy: rules.filter((r) => r.channelIds.includes(c.id)).map((r) => r.name)
		};
	});
	return {
		tab,
		filters: { schoolId, severity, status, ruleId },
		counts: {
			critical: active.filter((a) => a.status === 'open' && a.severity === 'critical').length,
			warning: active.filter((a) => a.status === 'open' && a.severity === 'warning').length,
			info: active.filter((a) => a.status === 'open' && a.severity === 'info').length,
			acknowledged: active.filter((a) => a.status === 'acknowledged').length,
			resolved: history.length,
			rulesEnabled: rules.filter((r) => r.enabled).length
		},
		active: active.filter((r) => matches(r) && (!status || r.status === status)),
		history: history.filter(matches),
		rules: rules.map((r) => ({ ...r, manageable: canManageFor(scope, r.schoolId) })),
		channels: channelRows,
		capabilities: manageAlerts ? notifyCapabilities() : { smtp: false, telegram: false },
		canAcknowledge: can(scope, 'command'),
		/** Deleting alert history is destructive, so it needs the alert admin permission. */
		canDelete: manageAlerts,
		/** Org-wide rules/channels need an unrestricted scope. */
		canManageGlobal: canManageFor(scope, null)
	};
};

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function publishEvent(e: FleetEvent) {
	try {
		await sql.notify(EVENTS_CHANNEL, JSON.stringify(e));
	} catch {
		// Live fan-out is best effort.
	}
}

function formId(fd: FormData): string | null {
	const id = String(fd.get('id') ?? '');
	return UUID.test(id) ? id : null;
}

/** Channels referenced by rules the user may not manage are off-limits for non-superadmins. */
async function assertChannelManageable(scope: Scope, channelId: string) {
	if (!can(scope, 'manage_alerts')) error(403, 'Forbidden');
	if (!scope.schoolIds) return;
	const users = await db
		.select({ schoolId: alertRule.schoolId })
		.from(alertRule)
		.where(dsql`${channelId}::uuid = any(${alertRule.channelIds})`);
	if (users.some((r) => !canManageFor(scope, r.schoolId))) error(403, 'Forbidden');
}

export const actions: Actions = {
	acknowledge: async (event) => {
		const scope = authorize(event.locals, 'command');
		const fd = await event.request.formData();
		const ids = fd
			.getAll('id')
			.map(String)
			.filter((id) => UUID.test(id))
			.slice(0, 500);
		if (!ids.length) return fail(400, { form: 'acknowledge' as const, errors: { id: 'required' } });

		const rows = await db
			.select({
				id: alert.id,
				deviceId: alert.deviceId,
				schoolId: device.schoolId,
				severity: alert.severity
			})
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(
				and(inArray(alert.id, ids), eq(alert.status, 'open'), schoolFilter(scope, device.schoolId))
			);
		if (rows.length) {
			await db
				.update(alert)
				.set({ status: 'acknowledged', acknowledgedAt: new Date(), acknowledgedBy: scope.userId })
				.where(
					and(
						inArray(
							alert.id,
							rows.map((r) => r.id)
						),
						eq(alert.status, 'open')
					)
				);
			await Promise.all(
				rows.map(async (r) => {
					await audit(
						event,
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
		}
		return { form: 'acknowledge' as const, count: rows.length };
	},

	deleteAlerts: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const ids = fd
			.getAll('id')
			.map(String)
			.filter((id) => UUID.test(id))
			.slice(0, 500);
		if (!ids.length)
			return fail(400, { form: 'deleteAlerts' as const, errors: { id: 'required' } });

		const rows = await db
			.select({
				id: alert.id,
				deviceId: alert.deviceId,
				schoolId: device.schoolId,
				severity: alert.severity,
				status: alert.status
			})
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			.where(and(inArray(alert.id, ids), schoolFilter(scope, device.schoolId)));
		if (!rows.length) return { form: 'deleteAlerts' as const, count: 0 };

		await db.delete(alert).where(
			inArray(
				alert.id,
				rows.map((r) => r.id)
			)
		);
		await Promise.all(
			rows.map(async (r) => {
				await audit(
					event,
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
		return { form: 'deleteAlerts' as const, count: rows.length };
	},

	saveRule: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		const parsed = parseRuleForm(fd);
		if (!parsed.ok) return fail(400, { form: 'rule' as const, errors: parsed.errors });
		const v = parsed.value;
		if (!canManageFor(scope, v.schoolId))
			return fail(403, { form: 'rule' as const, errors: { schoolId: 'forbidden' } });

		if (v.channelIds.length) {
			const found = await db
				.select({ id: notificationChannel.id })
				.from(notificationChannel)
				.where(inArray(notificationChannel.id, v.channelIds));
			if (found.length !== new Set(v.channelIds).size)
				return fail(400, { form: 'rule' as const, errors: { channelIds: 'unknown' } });
			// Attaching a channel owned by another school's rules is not allowed.
			for (const channelId of new Set(v.channelIds))
				await assertChannelManageable(scope, channelId);
		}

		if (id) {
			const [existing] = await db.select().from(alertRule).where(eq(alertRule.id, id));
			if (!existing || !canSee(scope, existing.schoolId)) error(404, 'Not found');
			if (!canManageFor(scope, existing.schoolId)) error(403, 'Forbidden');
			await db.update(alertRule).set(v).where(eq(alertRule.id, id));
			await audit(
				event,
				'alert_rule.update',
				{ type: 'alert_rule', id },
				{
					before: {
						name: existing.name,
						kind: existing.kind,
						threshold: existing.threshold,
						durationMin: existing.durationMin,
						severity: existing.severity,
						schoolId: existing.schoolId,
						channelIds: existing.channelIds,
						enabled: existing.enabled
					},
					after: v
				}
			);
			return { form: 'rule' as const, id, created: false };
		}
		const [row] = await db.insert(alertRule).values(v).returning({ id: alertRule.id });
		await audit(event, 'alert_rule.create', { type: 'alert_rule', id: row.id }, v);
		return { form: 'rule' as const, id: row.id, created: true };
	},

	toggleRule: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { form: 'toggleRule' as const, errors: { id: 'required' } });
		const [existing] = await db.select().from(alertRule).where(eq(alertRule.id, id));
		if (!existing || !canSee(scope, existing.schoolId)) error(404, 'Not found');
		if (!canManageFor(scope, existing.schoolId)) error(403, 'Forbidden');
		const enabled = fd.get('enabled') === 'true';
		await db.update(alertRule).set({ enabled }).where(eq(alertRule.id, id));
		await audit(
			event,
			enabled ? 'alert_rule.enable' : 'alert_rule.disable',
			{ type: 'alert_rule', id },
			{
				name: existing.name
			}
		);
		return { form: 'toggleRule' as const, id, enabled };
	},

	deleteRule: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { form: 'deleteRule' as const, errors: { id: 'required' } });
		const [existing] = await db.select().from(alertRule).where(eq(alertRule.id, id));
		if (!existing || !canSee(scope, existing.schoolId)) error(404, 'Not found');
		if (!canManageFor(scope, existing.schoolId)) error(403, 'Forbidden');
		// Alerts cascade with the rule.
		await db.delete(alertRule).where(eq(alertRule.id, id));
		await audit(
			event,
			'alert_rule.delete',
			{ type: 'alert_rule', id },
			{
				name: existing.name,
				kind: existing.kind
			}
		);
		return { form: 'deleteRule' as const, id };
	},

	saveChannel: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		const parsed = parseChannelForm(fd);
		if (!parsed.ok) return fail(400, { form: 'channel' as const, errors: parsed.errors });
		const { name, enabled, kind, config } = parsed.value;
		if (id) {
			await assertChannelManageable(scope, id);
			const [existing] = await db
				.select()
				.from(notificationChannel)
				.where(eq(notificationChannel.id, id));
			if (!existing) error(404, 'Not found');
			await db
				.update(notificationChannel)
				.set({ name, enabled, kind, config })
				.where(eq(notificationChannel.id, id));
			await audit(
				event,
				'notification_channel.update',
				{ type: 'notification_channel', id },
				{
					name,
					kind,
					enabled
				}
			);
			return { form: 'channel' as const, id, created: false };
		}
		const [row] = await db
			.insert(notificationChannel)
			.values({ name, enabled, kind, config })
			.returning({ id: notificationChannel.id });
		await audit(
			event,
			'notification_channel.create',
			{ type: 'notification_channel', id: row.id },
			{
				name,
				kind
			}
		);
		return { form: 'channel' as const, id: row.id, created: true };
	},

	deleteChannel: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { form: 'deleteChannel' as const, errors: { id: 'required' } });
		await assertChannelManageable(scope, id);
		const [existing] = await db
			.select()
			.from(notificationChannel)
			.where(eq(notificationChannel.id, id));
		if (!existing) error(404, 'Not found');
		await db.transaction(async (tx) => {
			await tx
				.update(alertRule)
				.set({ channelIds: dsql`array_remove(${alertRule.channelIds}, ${id}::uuid)` })
				.where(dsql`${id}::uuid = any(${alertRule.channelIds})`);
			await tx.delete(notificationChannel).where(eq(notificationChannel.id, id));
		});
		await audit(
			event,
			'notification_channel.delete',
			{ type: 'notification_channel', id },
			{
				name: existing.name,
				kind: existing.kind
			}
		);
		return { form: 'deleteChannel' as const, id };
	},

	testChannel: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { form: 'testChannel' as const, errors: { id: 'required' } });
		// Same ownership rule as save/delete: no testing someone else's channel.
		await assertChannelManageable(scope, id);
		const [ch] = await db.select().from(notificationChannel).where(eq(notificationChannel.id, id));
		if (!ch) error(404, 'Not found');
		const origin = event.url.origin;
		const subject = `🧪 [Tebeşir] Test bildirimi: ${ch.name}`;
		const result = await sendTest(ch, {
			subject,
			text: `Bu bir test bildirimidir. ${scope.email} tarafından ${new Date().toISOString()} tarihinde gönderildi.\n\n${origin}/alerts?tab=channels`,
			payload: {
				state: 'test',
				severity: 'info',
				title: 'Test notification',
				message: `Sent by ${scope.email}`,
				deviceName: '—',
				schoolName: '—',
				url: `${origin}/alerts?tab=channels`
			}
		});
		await audit(
			event,
			'notification_channel.test',
			{ type: 'notification_channel', id },
			{
				name: ch.name,
				kind: ch.kind,
				ok: result.ok,
				error: result.ok ? undefined : result.error
			}
		);
		return {
			form: 'testChannel' as const,
			id,
			ok: result.ok,
			error: result.ok ? null : result.error
		};
	}
};
