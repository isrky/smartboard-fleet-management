// Parse/validate the power-schedule editor form. No DB access (unit-tested).
import { powerSchedule, type PowerSchedule } from '../../protocol';
import {
	gridProblems,
	gridFromSchedule,
	isIsoDate,
	WEEK_ORDER
} from '../../components/alerts/schedule';

export type ScheduleScope =
	| { kind: 'global'; schoolId: null; groupId: null }
	| { kind: 'school'; schoolId: string; groupId: null }
	| { kind: 'group'; schoolId: null; groupId: string };

export type ScheduleInput = {
	name: string;
	enabled: boolean;
	scope: ScheduleScope;
	schedule: PowerSchedule;
};

export type ScheduleErrors = Partial<
	Record<
		'name' | 'scope' | 'schoolId' | 'groupId' | 'schedule' | 'timezone' | 'days' | 'holidays',
		string
	>
>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTimezone(tz: string): boolean {
	if (!tz || tz.length > 64) return false;
	try {
		new Intl.DateTimeFormat('en', { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

export function parseScheduleForm(
	fd: FormData
): { ok: true; value: ScheduleInput } | { ok: false; errors: ScheduleErrors } {
	const errors: ScheduleErrors = {};
	const name = String(fd.get('name') ?? '').trim();
	if (!name || name.length > 120) errors.name = 'required';
	const enabled = fd.get('enabled') === 'on' || fd.get('enabled') === 'true';

	let scope: ScheduleScope | null = null;
	const kind = String(fd.get('scope') ?? '');
	const schoolId = String(fd.get('schoolId') ?? '');
	const groupId = String(fd.get('groupId') ?? '');
	if (kind === 'global') scope = { kind, schoolId: null, groupId: null };
	else if (kind === 'school') {
		if (UUID.test(schoolId)) scope = { kind, schoolId, groupId: null };
		else errors.schoolId = 'required';
	} else if (kind === 'group') {
		if (UUID.test(groupId)) scope = { kind, schoolId: null, groupId };
		else errors.groupId = 'required';
	} else errors.scope = 'required';

	let raw: unknown = null;
	try {
		raw = JSON.parse(String(fd.get('schedule') ?? ''));
	} catch {
		errors.schedule = 'json';
	}
	let schedule: PowerSchedule | null = null;
	if (raw !== null) {
		const res = powerSchedule.safeParse(raw);
		if (!res.success) errors.schedule = 'invalid';
		else {
			const s = res.data;
			if (!isTimezone(s.timezone)) errors.timezone = 'invalid';
			const weekdays = s.days.map((d) => d.weekday);
			if (new Set(weekdays).size !== weekdays.length || weekdays.length !== WEEK_ORDER.length)
				errors.days = 'invalid';
			else if (gridProblems(gridFromSchedule(s)).length) errors.days = 'invalid';
			if (s.holidays.length > 400 || s.holidays.some((h) => !isIsoDate(h)))
				errors.holidays = 'invalid';
			// The table row's `enabled` is the source of truth; keep the payload in sync.
			schedule = { ...s, enabled, holidays: [...new Set(s.holidays)].sort() };
		}
	}

	if (Object.keys(errors).length || !scope || !schedule) return { ok: false, errors };
	return { ok: true, value: { name, enabled, scope, schedule } };
}
