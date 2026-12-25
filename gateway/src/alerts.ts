// Alert engine: periodically evaluates every enabled rule against every device in scope,
// opening and resolving alerts and sending notifications on transitions.
import { eq, gt, inArray, isNull, ne, sql as dsql } from 'drizzle-orm';
import { evaluateRule, type DeviceFacts } from '../../src/lib/server/core/alerts';
import type { PushEvent } from '../../src/lib/server/core/push';
import {
	alert,
	alertRule,
	device,
	deviceGroupMember,
	deviceMetric,
	devicePackage,
	packagePolicy,
	school
} from '../../src/lib/server/db/schema/fleet';
import { db, publish } from './ctx';
import { env } from './env';
import { log } from './log';
import { notify } from './notify';
import { push } from './push';

type Rule = typeof alertRule.$inferSelect;

export async function runAlertEngine() {
	const rules = await db.select().from(alertRule).where(eq(alertRule.enabled, true));
	if (!rules.length) return;

	const devices = await db
		.select({
			id: device.id,
			name: device.name,
			schoolId: device.schoolId,
			schoolName: school.name,
			status: device.status,
			lastSeenAt: device.lastSeenAt,
			telemetry: device.telemetry,
			upgradableCount: device.upgradableCount
		})
		.from(device)
		.innerJoin(school, eq(school.id, device.schoolId))
		.where(isNull(device.revokedAt));
	if (!devices.length) return;

	const forbidden = await forbiddenByDevice(devices);
	const averages = new Map<number, Map<string, DeviceFacts['avg']>>();
	const active = await db.select().from(alert).where(ne(alert.status, 'resolved'));
	const activeKey = new Map(active.map((a) => [`${a.ruleId}:${a.deviceId}`, a]));
	const now = new Date();
	const changes: PushEvent[] = [];

	for (const rule of rules) {
		if (!averages.has(rule.durationMin)) {
			averages.set(rule.durationMin, await averageMetrics(rule.durationMin));
		}
		const avg = averages.get(rule.durationMin)!;
		for (const d of devices) {
			if (rule.schoolId && rule.schoolId !== d.schoolId) continue;
			const t = d.telemetry;
			const facts: DeviceFacts = {
				deviceId: d.id,
				status: d.status,
				lastSeenAt: d.lastSeenAt,
				diskPct: t && t.diskTotalGb > 0 ? (t.diskUsedGb / t.diskTotalGb) * 100 : null,
				upgradableCount: d.upgradableCount,
				avg: avg.get(d.id) ?? null,
				forbiddenInstalled: forbidden.get(d.id) ?? []
			};
			const verdict = evaluateRule(rule, facts, now);
			const existing = activeKey.get(`${rule.id}:${d.id}`);
			if (verdict.firing && !existing) {
				const id = await openAlert(rule, d, verdict.message);
				if (id) changes.push(pushEvent('opened', id, rule, d, verdict.message));
			} else if (!verdict.firing && existing) {
				await resolveAlert(existing.id, rule, d, existing.message);
				changes.push(pushEvent('resolved', existing.id, rule, d, existing.message));
			}
		}
	}
	// Together at the end, so boards with the same problem share one notification.
	push(changes);
}

type Dev = { id: string; name: string; schoolId: string; schoolName: string };

function pushEvent(
	state: PushEvent['state'],
	alertId: string,
	rule: Rule,
	d: Dev,
	message: string
): PushEvent {
	return {
		state,
		alertId,
		ruleId: rule.id,
		ruleName: rule.name,
		severity: rule.severity,
		message,
		deviceId: d.id,
		deviceName: d.name,
		schoolId: d.schoolId,
		schoolName: d.schoolName
	};
}

/** Returns the new alert's id, or null when it was already open. */
async function openAlert(rule: Rule, d: Dev, message: string): Promise<string | null> {
	const [row] = await db
		.insert(alert)
		.values({ ruleId: rule.id, deviceId: d.id, severity: rule.severity, message })
		.onConflictDoNothing()
		.returning({ id: alert.id });
	if (!row) return null;
	log.info('alert opened', { rule: rule.name, deviceId: d.id, message });
	publish({
		type: 'alert',
		alertId: row.id,
		deviceId: d.id,
		schoolId: d.schoolId,
		status: 'open',
		severity: rule.severity
	});
	await notify(rule.channelIds, {
		state: 'opened',
		severity: rule.severity,
		title: rule.name,
		message,
		deviceName: d.name,
		schoolName: d.schoolName,
		url: `${env.PUBLIC_URL}/devices/${d.id}`
	});
	return row.id;
}

async function resolveAlert(id: string, rule: Rule, d: Dev, message: string) {
	await db
		.update(alert)
		.set({ status: 'resolved', resolvedAt: new Date() })
		.where(eq(alert.id, id));
	publish({
		type: 'alert',
		alertId: id,
		deviceId: d.id,
		schoolId: d.schoolId,
		status: 'resolved',
		severity: rule.severity
	});
	await notify(rule.channelIds, {
		state: 'resolved',
		severity: rule.severity,
		title: rule.name,
		message: `Resolved: ${message}`,
		deviceName: d.name,
		schoolName: d.schoolName,
		url: `${env.PUBLIC_URL}/devices/${d.id}`
	});
}

async function averageMetrics(minutes: number) {
	const since = new Date(Date.now() - minutes * 60_000);
	const rows = await db
		.select({
			deviceId: deviceMetric.deviceId,
			cpuPct: dsql<number>`avg(${deviceMetric.cpuPct})`.mapWith(Number),
			memPct: dsql<number>`avg(${deviceMetric.memPct})`.mapWith(Number),
			tempC: dsql<number | null>`avg(${deviceMetric.tempC})`,
			n: dsql<number>`count(*)`.mapWith(Number)
		})
		.from(deviceMetric)
		.where(gt(deviceMetric.ts, since))
		.groupBy(deviceMetric.deviceId);
	const out = new Map<string, DeviceFacts['avg']>();
	for (const r of rows) {
		// Require at least two samples so a single spike doesn't fire an alert.
		if (r.n >= 2) {
			out.set(r.deviceId, {
				cpuPct: r.cpuPct,
				memPct: r.memPct,
				tempC: r.tempC == null ? null : Number(r.tempC)
			});
		}
	}
	return out;
}

/** device id -> forbidden packages installed on it, per the policies that apply to it. */
async function forbiddenByDevice(devices: { id: string; schoolId: string }[]) {
	const out = new Map<string, string[]>();
	const policies = (
		await db.select().from(packagePolicy).where(eq(packagePolicy.enabled, true))
	).filter((p) => p.forbidden.length);
	if (!policies.length) return out;

	const names = [...new Set(policies.flatMap((p) => p.forbidden))];
	const [installed, members] = await Promise.all([
		db
			.select({ deviceId: devicePackage.deviceId, name: devicePackage.name })
			.from(devicePackage)
			.where(inArray(devicePackage.name, names)),
		db.select().from(deviceGroupMember)
	]);
	const groupsOf = new Map<string, Set<string>>();
	for (const m of members) {
		if (!groupsOf.has(m.deviceId)) groupsOf.set(m.deviceId, new Set());
		groupsOf.get(m.deviceId)!.add(m.groupId);
	}
	const schoolOf = new Map(devices.map((d) => [d.id, d.schoolId]));

	for (const row of installed) {
		const applies = policies.some(
			(p) =>
				p.forbidden.includes(row.name) &&
				(!p.schoolId || p.schoolId === schoolOf.get(row.deviceId)) &&
				(!p.groupId || groupsOf.get(row.deviceId)?.has(p.groupId))
		);
		if (applies) out.set(row.deviceId, [...(out.get(row.deviceId) ?? []), row.name]);
	}
	return out;
}
