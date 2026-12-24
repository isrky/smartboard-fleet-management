// Form parsing/validation for automations. No DB access (script/release existence is checked
// by the page server); pure enough to unit-test.
import { commandArgs, commandKinds, type CommandKind } from '../../protocol';
import {
	DEFAULT_TIMEZONE,
	TIME_RE,
	automationFrequencies,
	validateSchedule,
	type AutomationFrequency,
	type AutomationSchedule
} from './schedule';

export type AutomationScope =
	{ kind: 'all' } | { kind: 'school'; schoolId: string } | { kind: 'group'; groupId: string };

export type AutomationInput = {
	name: string;
	kind: CommandKind;
	args: Record<string, unknown>;
	scope: AutomationScope;
	schedule: AutomationSchedule;
	enabled: boolean;
};

export type AutomationErrors = Partial<
	Record<
		| 'name'
		| 'kind'
		| 'args'
		| 'scope'
		| 'schoolId'
		| 'groupId'
		| 'frequency'
		| 'time'
		| 'weekday'
		| 'dayOfMonth'
		| 'timezone'
		| 'enabled',
		string
	>
>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

function str(fd: FormData, key: string): string {
	return String(fd.get(key) ?? '').trim();
}

function int(fd: FormData, key: string, fallback: number): number {
	const n = Number.parseInt(str(fd, key), 10);
	return Number.isFinite(n) ? n : fallback;
}

function words(value: string): string[] {
	return [
		...new Set(
			value
				.split(/[\s,]+/)
				.map((w) => w.trim())
				.filter(Boolean)
		)
	];
}

/**
 * Kinds an automation can store. A pushed file or a video needs its own dialog, and the server
 * pushes power schedules itself.
 */
export const automationKinds: CommandKind[] = commandKinds.filter(
	(k) => k !== 'set_power_schedule' && k !== 'push_file' && k !== 'play_video_url'
);

/** Command arguments as the automation stores them (server-side builders fill script/update). */
export function parseAutomationArgs(
	kind: CommandKind,
	fd: FormData
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
	switch (kind) {
		case 'reboot':
		case 'shutdown':
			return { ok: true, args: { delaySec: int(fd, 'delaySec', 0) } };
		case 'message':
			return {
				ok: true,
				args: {
					title: str(fd, 'title'),
					body: str(fd, 'body'),
					style: str(fd, 'style') === 'fullscreen' ? 'fullscreen' : 'toast',
					durationSec: int(fd, 'durationSec', 15)
				}
			};
		case 'set_volume':
		case 'set_brightness':
			return { ok: true, args: { pct: int(fd, 'pct', 50) } };
		case 'apt_install':
		case 'apt_remove':
		case 'apt_upgrade': {
			const packages = words(str(fd, 'packages'));
			if (kind !== 'apt_upgrade' && packages.length === 0) {
				return { ok: false, error: 'packages' };
			}
			return { ok: true, args: { packages } };
		}
		case 'run_script': {
			const scriptId = str(fd, 'scriptId');
			if (!UUID.test(scriptId)) return { ok: false, error: 'script' };
			return { ok: true, args: { scriptId } };
		}
		case 'collect_logs':
			return { ok: true, args: { sinceHours: int(fd, 'sinceHours', 24) } };
		case 'wake_neighbor': {
			const macs = words(str(fd, 'macs'));
			if (macs.some((m) => !MAC.test(m))) return { ok: false, error: 'macs' };
			return { ok: true, args: { macs } };
		}
		case 'agent_update': {
			const version = str(fd, 'version');
			if (!version) return { ok: false, error: 'version' };
			return { ok: true, args: { version } };
		}
		case 'lock_screen':
		case 'unlock_screen':
		case 'touch_lock':
		case 'touch_unlock':
		case 'screenshot':
			return { ok: true, args: {} };
		default:
			return { ok: false, error: 'kind' };
	}
}

export function parseAutomationForm(
	fd: FormData
): { ok: true; value: AutomationInput } | { ok: false; errors: AutomationErrors } {
	const errors: AutomationErrors = {};
	const name = str(fd, 'name');
	if (!name || name.length > 120) errors.name = 'required';

	const kind = str(fd, 'kind') as CommandKind;
	if (!commandKinds.includes(kind) || kind === 'set_power_schedule') errors.kind = 'invalid';

	let scope: AutomationScope | null = null;
	const targetKind = str(fd, 'targetKind');
	if (targetKind === 'all') scope = { kind: 'all' };
	else if (targetKind === 'school') {
		const schoolId = str(fd, 'schoolId');
		if (UUID.test(schoolId)) scope = { kind: 'school', schoolId };
		else errors.schoolId = 'required';
	} else if (targetKind === 'group') {
		const groupId = str(fd, 'groupId');
		if (UUID.test(groupId)) scope = { kind: 'group', groupId };
		else errors.groupId = 'required';
	} else errors.scope = 'required';

	const frequency = str(fd, 'frequency') as AutomationFrequency;
	if (!automationFrequencies.includes(frequency)) errors.frequency = 'invalid';
	const time = str(fd, 'time') || '03:00';
	if (!TIME_RE.test(time)) errors.time = 'invalid';
	const weekday = frequency === 'weekly' ? int(fd, 'weekday', 1) : null;
	const dayOfMonth = frequency === 'monthly' ? int(fd, 'dayOfMonth', 1) : null;
	const schedule: AutomationSchedule = {
		frequency: automationFrequencies.includes(frequency) ? frequency : 'weekly',
		time,
		weekday,
		dayOfMonth,
		timezone: DEFAULT_TIMEZONE
	};
	const scheduleError = validateSchedule(schedule);
	if (scheduleError) errors[scheduleError as keyof AutomationErrors] = 'invalid';

	let args: Record<string, unknown> = {};
	if (!errors.kind) {
		const parsed = parseAutomationArgs(kind, fd);
		if (!parsed.ok) {
			errors.args = parsed.error;
		} else {
			// Script bodies and release URLs are built server-side; only their ids/versions are
			// stored here. Everything else must match the protocol schema.
			if (kind !== 'run_script' && kind !== 'agent_update') {
				const validated = commandArgs[kind].safeParse(parsed.args);
				if (!validated.success) errors.args = validated.error.issues[0]?.message ?? 'invalid';
				else args = validated.data as Record<string, unknown>;
			} else {
				args = parsed.args;
			}
		}
	}

	if (Object.keys(errors).length || !scope) return { ok: false, errors };
	return {
		ok: true,
		value: {
			name,
			kind,
			args,
			scope,
			schedule,
			enabled: fd.get('enabled') === 'on' || fd.get('enabled') === 'true'
		}
	};
}
