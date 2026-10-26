import { error, fail } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import { commandKinds, type CommandKind } from '$lib/protocol';
import { canManageFor } from '$lib/server/alerts/access';
import { audit } from '$lib/server/audit';
import { executeAutomation } from '$lib/server/automation/run';
import { nextRun, type AutomationSchedule } from '$lib/server/automation/schedule';
import { parseAutomationForm } from '$lib/server/automation/forms';
import { privilegedKinds } from '$lib/server/commands';
import { resolveTargets } from '$lib/server/core/targets';
import { db } from '$lib/server/db';
import {
	agentRelease,
	agentReleaseFile,
	automation,
	deviceGroup,
	school,
	script,
	type JobTarget
} from '$lib/server/db/schema';
import { authorize, can, schoolFilter, type Scope } from '$lib/server/rbac';
import { loadSchedules, scheduleActions } from '$lib/server/schedules/page';
import { targetOptions } from '$lib/server/software/queries';
import type { Actions, PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formId(fd: FormData): string | null {
	const id = String(fd.get('id') ?? '');
	return UUID.test(id) ? id : null;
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

async function loadManageable(scope: Scope, id: string) {
	const [row] = await db.select().from(automation).where(eq(automation.id, id));
	if (!row) error(404, 'Not found');
	if (!canManageFor(scope, row.schoolId)) error(403, 'Forbidden');
	return row;
}

export const load: PageServerLoad = async (event) => {
	const { locals, url } = event;
	const scope = authorize(locals, 'view');
	const canManage = can(scope, 'manage_alerts');
	const [rows, targets, schedules] = await Promise.all([
		db
			.select()
			.from(automation)
			.where(scope.schoolIds ? schoolFilter(scope, automation.schoolId) : undefined)
			.orderBy(asc(automation.nextRunAt)),
		targetOptions(scope),
		loadSchedules(event)
	]);

	const schoolNames = new Map(targets.schools.map((s) => [s.id, s.name]));
	const groupNames = new Map(targets.groups.map((g) => [g.id, g.name]));
	const kinds = commandKinds.filter(
		(k) =>
			k !== 'set_power_schedule' && (!privilegedKinds.includes(k) || can(scope, 'manage_software'))
	) as CommandKind[];

	const [scripts, releases] = await Promise.all([
		db
			.select({ id: script.id, name: script.name, version: script.version })
			.from(script)
			.orderBy(asc(script.name)),
		db
			.select({ version: agentRelease.version, channel: agentRelease.channel })
			.from(agentRelease)
			.innerJoin(
				agentReleaseFile,
				and(eq(agentReleaseFile.version, agentRelease.version), eq(agentReleaseFile.kind, 'binary'))
			)
			.orderBy(asc(agentRelease.version))
	]);

	return {
		tab:
			url.searchParams.get('tab') === 'schedules'
				? ('schedules' as const)
				: ('automations' as const),
		automations: rows.map((row) => {
			const groupId = row.target.groupIds?.length === 1 ? row.target.groupIds[0] : null;
			const schoolId = row.target.schoolIds?.length === 1 ? row.target.schoolIds[0] : null;
			return {
				id: row.id,
				name: row.name,
				kind: row.kind,
				args: row.args,
				target: row.target,
				targetKind: groupId
					? ('group' as const)
					: schoolId
						? ('school' as const)
						: ('all' as const),
				targetName: groupId
					? (groupNames.get(groupId) ?? null)
					: schoolId
						? (schoolNames.get(schoolId) ?? null)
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
				manageable: canManage && canManageFor(scope, row.schoolId)
			};
		}),
		targets,
		canManage,
		kinds,
		scripts,
		releases,
		...schedules
	};
};

export const actions: Actions = {
	save: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const parsed = parseAutomationForm(fd);
		if (!parsed.ok) return fail(400, { errors: parsed.errors });
		const value = parsed.value;

		if (!commandKinds.includes(value.kind) || value.kind === 'set_power_schedule') {
			return fail(400, { errors: { kind: 'invalid' } });
		}
		if (privilegedKinds.includes(value.kind) && !can(scope, 'manage_software')) {
			return fail(403, { errors: { kind: 'forbidden' } });
		}

		let owner: string | null = null;
		// `{}` means "all boards in scope" resolved at run time, so schools added later are
		// included. Explicit school/group targets stay fixed.
		let target: JobTarget = {};
		let checkTarget: JobTarget;
		if (value.scope.kind === 'all') {
			if (!canManageFor(scope, null)) return fail(403, { errors: { scope: 'forbidden' } });
			const schools = await db
				.select({ id: school.id })
				.from(school)
				.where(schoolFilter(scope, school.id));
			if (schools.length === 0) return fail(400, { errors: { scope: 'no_schools' } });
			checkTarget = { schoolIds: schools.map((s) => s.id) };
		} else if (value.scope.kind === 'school') {
			if (!canManageFor(scope, value.scope.schoolId)) {
				return fail(403, { errors: { schoolId: 'forbidden' } });
			}
			owner = value.scope.schoolId;
			target = { schoolIds: [value.scope.schoolId] };
			checkTarget = target;
		} else {
			const [group] = await db
				.select({ schoolId: deviceGroup.schoolId })
				.from(deviceGroup)
				.where(eq(deviceGroup.id, value.scope.groupId));
			if (!group) return fail(400, { errors: { groupId: 'required' } });
			if (!canManageFor(scope, group.schoolId)) {
				return fail(403, { errors: { groupId: 'forbidden' } });
			}
			owner = group.schoolId;
			target = { groupIds: [value.scope.groupId] };
			checkTarget = target;
		}

		// Script bodies/release URLs are rebuilt at run time; validate the source rows now.
		if (value.kind === 'run_script') {
			const scriptId = String(value.args.scriptId ?? '');
			const [row] = await db.select({ id: script.id }).from(script).where(eq(script.id, scriptId));
			if (!row) return fail(400, { errors: { args: 'script' } });
		} else if (value.kind === 'agent_update') {
			const version = String(value.args.version ?? '');
			const [row] = await db
				.select({ version: agentRelease.version })
				.from(agentRelease)
				.innerJoin(
					agentReleaseFile,
					and(
						eq(agentReleaseFile.version, agentRelease.version),
						eq(agentReleaseFile.kind, 'binary')
					)
				)
				.where(eq(agentRelease.version, version));
			if (!row) return fail(400, { errors: { args: 'version' } });
		}

		const deviceIds = await resolveTargets(db, checkTarget, scope.schoolIds);
		if (deviceIds.length === 0) return fail(400, { errors: { scope: 'no_devices' } });

		const next = nextRun(value.schedule);
		const values = {
			name: value.name,
			schoolId: owner,
			kind: value.kind,
			args: value.args,
			target,
			frequency: value.schedule.frequency,
			time: value.schedule.time,
			weekday: value.schedule.weekday,
			dayOfMonth: value.schedule.dayOfMonth,
			timezone: value.schedule.timezone,
			enabled: value.enabled,
			nextRunAt: next
		};

		const id = formId(fd);
		if (id) {
			const before = await loadManageable(scope, id);
			await db.update(automation).set(values).where(eq(automation.id, id));
			await audit(
				event,
				'automation.update',
				{ type: 'automation', id },
				{
					before: { name: before.name, kind: before.kind, enabled: before.enabled },
					after: { name: values.name, kind: values.kind, enabled: values.enabled }
				}
			);
			return { saved: id, created: false };
		}
		const [row] = await db
			.insert(automation)
			.values({ ...values, createdBy: scope.userId })
			.returning({ id: automation.id });
		await audit(event, 'automation.create', { type: 'automation', id: row.id }, values);
		return { saved: row.id, created: true };
	},

	toggle: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { errors: { id: 'required' } });
		const row = await loadManageable(scope, id);
		const enabled = fd.get('enabled') === 'true';
		await db
			.update(automation)
			.set({
				enabled,
				nextRunAt: enabled ? nextRun(scheduleOf(row)) : row.nextRunAt
			})
			.where(eq(automation.id, id));
		await audit(
			event,
			enabled ? 'automation.enable' : 'automation.disable',
			{ type: 'automation', id },
			{ name: row.name }
		);
		return { toggled: id, enabled };
	},

	delete: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { errors: { id: 'required' } });
		const row = await loadManageable(scope, id);
		await db.delete(automation).where(eq(automation.id, id));
		await audit(
			event,
			'automation.delete',
			{ type: 'automation', id },
			{ name: row.name, kind: row.kind }
		);
		return { deleted: id };
	},

	scheduleSave: (event) => scheduleActions.save(event),
	scheduleToggle: (event) => scheduleActions.toggle(event),
	scheduleDelete: (event) => scheduleActions.delete(event),
	run: async (event) => {
		const scope = authorize(event.locals, 'manage_alerts');
		const fd = await event.request.formData();
		const id = formId(fd);
		if (!id) return fail(400, { errors: { id: 'required' } });
		const row = await loadManageable(scope, id);
		try {
			const result = await executeAutomation(row);
			await db
				.update(automation)
				.set({ lastRunAt: new Date(), lastJobId: result.jobId, lastError: null })
				.where(eq(automation.id, id));
			return { ran: id, ...result };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			await db
				.update(automation)
				.set({ lastRunAt: new Date(), lastError: message.slice(0, 1000) })
				.where(eq(automation.id, id));
			return fail(400, { errors: { run: message } });
		}
	}
};
