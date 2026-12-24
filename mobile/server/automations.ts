// Automations and power schedules (web: /automation).
import { and, asc, eq, isNull } from 'drizzle-orm';
import { automationKinds, parseAutomationForm } from '../../src/lib/server/automation/forms';
import { nextRun } from '../../src/lib/server/automation/schedule';
import { pickSchedule } from '../../src/lib/server/core/agent-config';
import { resolveTargets } from '../../src/lib/server/core/targets';
import type { Automation, JobTarget } from '../../src/lib/server/db/schema';
import { parseScheduleForm } from '../../src/lib/server/schedules/forms';
import { executeAutomation } from './commands';
import {
	audit,
	canManageFor,
	canSee,
	db,
	pushConfig,
	requireManageFor,
	schema,
	type Scope
} from './context';
import { asInput, bool, fail, failForm, schoolWhere, toForm, uuidOrNull } from './http';
import { requireKind, sendableKinds } from './jobs';
import { storedMessage } from './messages';
import {
	deviceWhere,
	groupOptions,
	releaseOptions,
	schoolOptions,
	scriptOptions,
	visibleScripts
} from './queries';
import { route, type Ctx, type Route } from './router';

const { automation, device, deviceGroup, deviceGroupMember, powerScheduleTable, room, school } =
	schema;

const only = (ids: string[] | undefined) => (ids?.length === 1 ? ids[0] : null);

async function schoolNames() {
	const rows = await db.select({ id: school.id, name: school.name }).from(school);
	return new Map(rows.map((s) => [s.id, s.name]));
}

// ---------------------------------------------------------------------------
// Automations

async function list({ scope }: Ctx) {
	const [rows, schools, groups] = await Promise.all([
		db
			.select()
			.from(automation)
			.where(schoolWhere(scope, automation.schoolId))
			.orderBy(asc(automation.nextRunAt)),
		schoolNames(),
		groupOptions(scope)
	]);
	const groupNames = new Map(groups.map((g) => [g.id, g.name]));
	return rows.map((row) => {
		const groupId = only(row.target.groupIds);
		const schoolId = only(row.target.schoolIds);
		return {
			id: row.id,
			name: row.name,
			kind: row.kind,
			args: row.args,
			target: row.target,
			targetKind: groupId ? 'group' : schoolId ? 'school' : 'all',
			targetName: groupId
				? (groupNames.get(groupId) ?? null)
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
			lastError: storedMessage(row.lastError),
			manageable: canManageFor(scope, row.schoolId)
		};
	});
}

async function options({ scope }: Ctx) {
	const [schools, groups, scripts, releases] = await Promise.all([
		schoolOptions(scope),
		groupOptions(scope),
		scriptOptions(scope),
		releaseOptions()
	]);
	return {
		schools,
		groups: groups.filter((g) => canManageFor(scope, g.schoolId)),
		scripts,
		releases,
		// Only kinds the form parser can store; e.g. a pushed file has no saved form.
		kinds: sendableKinds(scope).filter((k) => automationKinds.includes(k)),
		canManageGlobal: canManageFor(scope, null)
	};
}

async function loadAutomation(scope: Scope, id: string): Promise<Automation> {
	const [row] = await db.select().from(automation).where(eq(automation.id, id));
	if (!row || !canSee(scope, row.schoolId)) return fail(404, 'not_found');
	requireManageFor(scope, row.schoolId);
	return row;
}

/** `{}` means "all boards in scope", resolved at run time so schools added later are included. */
async function resolveTarget(
	scope: Scope,
	value: { kind: 'all' } | { kind: 'school'; schoolId: string } | { kind: 'group'; groupId: string }
): Promise<{ owner: string | null; target: JobTarget; check: JobTarget }> {
	if (value.kind === 'all') {
		requireManageFor(scope, null);
		const schools = await schoolOptions(scope);
		if (schools.length === 0) fail(400, 'automation.scope', 'no_schools');
		return { owner: null, target: {}, check: { schoolIds: schools.map((s) => s.id) } };
	}
	if (value.kind === 'school') {
		requireManageFor(scope, value.schoolId);
		const target = { schoolIds: [value.schoolId] };
		return { owner: value.schoolId, target, check: target };
	}
	const [group] = await db
		.select({ schoolId: deviceGroup.schoolId })
		.from(deviceGroup)
		.where(eq(deviceGroup.id, value.groupId));
	if (!group) return fail(400, 'automation.groupId');
	requireManageFor(scope, group.schoolId);
	const target = { groupIds: [value.groupId] };
	return { owner: group.schoolId, target, check: target };
}

async function save({ scope, ip, input, p }: Ctx) {
	const existing = p.id ? await loadAutomation(scope, p.id) : null;
	// The apps send nested objects; the web's parser reads flat fields.
	const args = asInput(input.args);
	const words = (v: unknown) => (Array.isArray(v) ? v.join(' ') : v);
	const target = asInput(input.target);
	const schedule = asInput(input.schedule);
	const parsed = parseAutomationForm(
		toForm({
			...args,
			packages: words(args.packages),
			macs: words(args.macs),
			name: input.name,
			kind: input.kind,
			enabled: input.enabled,
			targetKind: target.kind,
			schoolId: target.schoolId,
			groupId: target.groupId,
			frequency: schedule.frequency,
			time: schedule.time,
			weekday: schedule.weekday,
			dayOfMonth: schedule.dayOfMonth
		})
	);
	if (!parsed.ok) return failForm('automation', parsed.errors);
	const value = parsed.value;
	requireKind(scope, value.kind);
	const { owner, target: stored, check } = await resolveTarget(scope, value.scope);

	// Script bodies and release URLs are rebuilt at run time; check that the source rows exist.
	if (value.kind === 'run_script') {
		const [row] = await db
			.select({ id: schema.script.id })
			.from(schema.script)
			.where(and(eq(schema.script.id, String(value.args.scriptId)), visibleScripts(scope)));
		if (!row) fail(400, 'automation.args', 'script');
	} else if (value.kind === 'agent_update') {
		const releases = await releaseOptions();
		if (!releases.some((r) => r.version === value.args.version))
			fail(400, 'automation.args', 'version');
	}
	if ((await resolveTargets(db, check, scope.schoolIds)).length === 0)
		fail(400, 'automation.scope', 'no_devices');

	const values = {
		name: value.name,
		schoolId: owner,
		kind: value.kind,
		args: value.args,
		target: stored,
		...value.schedule,
		enabled: value.enabled,
		nextRunAt: nextRun(value.schedule)
	};
	if (existing) {
		await db.update(automation).set(values).where(eq(automation.id, existing.id));
		await audit(
			scope,
			ip,
			'automation.update',
			{ type: 'automation', id: existing.id, schoolId: owner },
			{
				before: { name: existing.name, kind: existing.kind, enabled: existing.enabled },
				after: { name: values.name, kind: values.kind, enabled: values.enabled }
			}
		);
		return { id: existing.id, created: false };
	}
	const [row] = await db
		.insert(automation)
		.values({ ...values, createdBy: scope.userId })
		.returning({ id: automation.id });
	await audit(
		scope,
		ip,
		'automation.create',
		{ type: 'automation', id: row.id, schoolId: owner },
		values
	);
	return { id: row.id, created: true };
}

async function toggle({ scope, ip, input, p }: Ctx) {
	const row = await loadAutomation(scope, p.id);
	const enabled = bool(input.enabled);
	await db
		.update(automation)
		.set({ enabled, nextRunAt: enabled ? nextRun(row) : row.nextRunAt })
		.where(eq(automation.id, row.id));
	await audit(
		scope,
		ip,
		enabled ? 'automation.enable' : 'automation.disable',
		{ type: 'automation', id: row.id, schoolId: row.schoolId },
		{ name: row.name }
	);
	return { id: row.id, enabled };
}

async function remove({ scope, ip, p }: Ctx) {
	const row = await loadAutomation(scope, p.id);
	await db.delete(automation).where(eq(automation.id, row.id));
	await audit(
		scope,
		ip,
		'automation.delete',
		{ type: 'automation', id: row.id, schoolId: row.schoolId },
		{ name: row.name, kind: row.kind }
	);
	return { id: row.id };
}

/** Runs with its creator's rights and writes the audit entry itself, like the scheduler does. */
async function run({ scope, p }: Ctx) {
	const row = await loadAutomation(scope, p.id);
	try {
		const result = await executeAutomation(row);
		await db
			.update(automation)
			.set({ lastRunAt: new Date(), lastJobId: result.jobId, lastError: null })
			.where(eq(automation.id, row.id));
		return result;
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		await db
			.update(automation)
			.set({ lastRunAt: new Date(), lastError: message.slice(0, 1000) })
			.where(eq(automation.id, row.id));
		return fail(400, message);
	}
}

// ---------------------------------------------------------------------------
// Power schedules

type ScheduleTarget = { schoolId: string | null; groupId: string | null };
const tierOf = (r: ScheduleTarget) => (r.groupId ? 'group' : r.schoolId ? 'school' : 'global');

async function listSchedules({ scope }: Ctx) {
	const [rows, groups, schools] = await Promise.all([
		db.select().from(powerScheduleTable).orderBy(asc(powerScheduleTable.name)),
		groupOptions(scope),
		schoolNames()
	]);
	const groupById = new Map(groups.map((g) => [g.id, g]));
	return rows
		.filter((r) => (r.groupId ? groupById.has(r.groupId) : canSee(scope, r.schoolId)))
		.map((r) => {
			const group = r.groupId ? groupById.get(r.groupId) : undefined;
			// Same target, enabled and newer: this row never wins.
			const newer = r.enabled
				? rows
						.filter(
							(o) =>
								o.id !== r.id &&
								o.enabled &&
								o.groupId === r.groupId &&
								(r.groupId !== null || o.schoolId === r.schoolId) &&
								o.createdAt > r.createdAt
						)
						.sort((a, b) => +b.createdAt - +a.createdAt)[0]
				: undefined;
			return {
				id: r.id,
				name: r.name,
				tier: tierOf(r),
				schoolId: r.schoolId,
				groupId: r.groupId,
				targetName: group?.name ?? (r.schoolId ? (schools.get(r.schoolId) ?? null) : null),
				schedule: r.schedule,
				enabled: r.enabled,
				createdAt: r.createdAt,
				manageable: canManageFor(scope, r.groupId ? (group?.schoolId ?? null) : r.schoolId),
				shadowedBy: newer?.name ?? null
			};
		});
}

async function scheduleOptions({ scope }: Ctx) {
	const [groups, boards, schools] = await Promise.all([
		groupOptions(scope),
		db
			.select({
				id: device.id,
				name: device.name,
				schoolName: school.name,
				roomName: room.name
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(deviceWhere(scope))
			.orderBy(asc(school.name), asc(device.name))
			.limit(3000),
		schoolOptions(scope)
	]);
	return {
		groups: groups.filter((g) => canManageFor(scope, g.schoolId)),
		boards,
		schools,
		manageableSchoolIds: schools.map((s) => s.id).filter((id) => canManageFor(scope, id)),
		canManageGlobal: canManageFor(scope, null)
	};
}

/** The school a schedule belongs to for permission purposes (group → its school). */
async function ownerOf(row: ScheduleTarget): Promise<string | null> {
	if (!row.groupId) return row.schoolId;
	const [g] = await db
		.select({ schoolId: deviceGroup.schoolId })
		.from(deviceGroup)
		.where(eq(deviceGroup.id, row.groupId));
	return g ? g.schoolId : fail(400, 'schedule.groupId');
}

async function loadSchedule(scope: Scope, id: string) {
	const [row] = await db.select().from(powerScheduleTable).where(eq(powerScheduleTable.id, id));
	if (!row) return fail(404, 'not_found');
	const owner = await ownerOf(row);
	if (!canSee(scope, owner)) fail(404, 'not_found');
	requireManageFor(scope, owner);
	return { row, owner };
}

async function saveSchedule({ scope, ip, input, p }: Ctx) {
	const existing = p.id ? await loadSchedule(scope, p.id) : null;
	const target = asInput(input.scope);
	const parsed = parseScheduleForm(
		toForm({
			name: input.name,
			enabled: input.enabled,
			scope: target.kind,
			schoolId: target.schoolId,
			groupId: target.groupId,
			schedule: JSON.stringify(input.schedule ?? null)
		})
	);
	if (!parsed.ok) return failForm('schedule', parsed.errors);
	const { name, enabled, scope: s, schedule } = parsed.value;
	const owner = await ownerOf(s);
	requireManageFor(scope, owner);
	const values = { name, enabled, schoolId: s.schoolId, groupId: s.groupId, schedule };
	if (existing) {
		const { row } = existing;
		await db.update(powerScheduleTable).set(values).where(eq(powerScheduleTable.id, row.id));
		await audit(
			scope,
			ip,
			'power_schedule.update',
			{ type: 'power_schedule', id: row.id, schoolId: owner },
			{
				before: {
					name: row.name,
					enabled: row.enabled,
					schoolId: row.schoolId,
					groupId: row.groupId,
					schedule: row.schedule
				},
				after: values
			}
		);
		await pushConfig();
		return { id: row.id, created: false };
	}
	const [row] = await db
		.insert(powerScheduleTable)
		.values(values)
		.returning({ id: powerScheduleTable.id });
	await audit(
		scope,
		ip,
		'power_schedule.create',
		{ type: 'power_schedule', id: row.id, schoolId: owner },
		values
	);
	await pushConfig();
	return { id: row.id, created: true };
}

async function toggleSchedule({ scope, ip, input, p }: Ctx) {
	const { row, owner } = await loadSchedule(scope, p.id);
	const enabled = bool(input.enabled);
	await db
		.update(powerScheduleTable)
		.set({ enabled, schedule: { ...row.schedule, enabled } })
		.where(eq(powerScheduleTable.id, row.id));
	await audit(
		scope,
		ip,
		enabled ? 'power_schedule.enable' : 'power_schedule.disable',
		{ type: 'power_schedule', id: row.id, schoolId: owner },
		{ name: row.name }
	);
	await pushConfig();
	return { id: row.id, enabled };
}

async function deleteSchedule({ scope, ip, p }: Ctx) {
	const { row, owner } = await loadSchedule(scope, p.id);
	await db.delete(powerScheduleTable).where(eq(powerScheduleTable.id, row.id));
	await audit(
		scope,
		ip,
		'power_schedule.delete',
		{ type: 'power_schedule', id: row.id, schoolId: owner },
		{ name: row.name }
	);
	await pushConfig();
	return { id: row.id };
}

/** Which schedule does a board actually get? Same resolution as the gateway's agent config. */
async function effective({ scope, url }: Ctx) {
	const boardId = uuidOrNull(url.searchParams.get('board')) ?? fail(404, 'not_found');
	const [dev] = await db
		.select({
			id: device.id,
			name: device.name,
			schoolId: device.schoolId,
			schoolName: school.name,
			roomName: room.name,
			status: device.status
		})
		.from(device)
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.where(
			and(eq(device.id, boardId), isNull(device.revokedAt), schoolWhere(scope, device.schoolId))
		);
	if (!dev) return fail(404, 'not_found');
	const [groups, rows] = await Promise.all([
		db
			.select({ id: deviceGroup.id, name: deviceGroup.name })
			.from(deviceGroupMember)
			.innerJoin(deviceGroup, eq(deviceGroup.id, deviceGroupMember.groupId))
			.where(eq(deviceGroupMember.deviceId, dev.id)),
		db.select().from(powerScheduleTable).where(eq(powerScheduleTable.enabled, true))
	]);
	const groupIds = groups.map((g) => g.id);
	const applicable = rows.filter((r) =>
		r.groupId ? groupIds.includes(r.groupId) : !r.schoolId || r.schoolId === dev.schoolId
	);
	const picked = pickSchedule([...applicable], { schoolId: dev.schoolId, groupIds });
	const winner = picked ? applicable.find((r) => r.schedule === picked) : undefined;
	return {
		device: dev,
		groups,
		winner: winner
			? {
					id: winner.id,
					name: winner.name,
					tier: tierOf(winner),
					schedule: winner.schedule
				}
			: null,
		shadowed: applicable
			.filter((r) => r.id !== winner?.id)
			.map((r) => ({ id: r.id, name: r.name, tier: tierOf(r) }))
	};
}

export const automationRoutes: Route[] = [
	route('GET', '/api/v1/automations', 'view', list),
	route('GET', '/api/v1/automations/options', 'manage_alerts', options),
	route('POST', '/api/v1/automations', 'manage_alerts', save),
	route('SAVE', '/api/v1/automations/:id', 'manage_alerts', save),
	route('DELETE', '/api/v1/automations/:id', 'manage_alerts', remove),
	route('POST', '/api/v1/automations/:id/toggle', 'manage_alerts', toggle),
	route('POST', '/api/v1/automations/:id/run', 'manage_alerts', run),
	route('GET', '/api/v1/schedules', 'view', listSchedules),
	route('GET', '/api/v1/schedules/options', 'view', scheduleOptions),
	route('GET', '/api/v1/schedules/effective', 'view', effective),
	route('POST', '/api/v1/schedules', 'manage_alerts', saveSchedule),
	route('SAVE', '/api/v1/schedules/:id', 'manage_alerts', saveSchedule),
	route('DELETE', '/api/v1/schedules/:id', 'manage_alerts', deleteSchedule),
	route('POST', '/api/v1/schedules/:id/toggle', 'manage_alerts', toggleSchedule)
];
