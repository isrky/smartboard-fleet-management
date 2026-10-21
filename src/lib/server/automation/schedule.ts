// Recurrence maths for automations. Kept free of DB/env imports so it can be unit-tested.
// Times are local wall-clock times in `timezone` (Europe/Istanbul by default); the DB stores
// the resulting UTC instant in `automation.next_run_at`.

export const automationFrequencies = ['daily', 'weekly', 'monthly'] as const;
export type AutomationFrequency = (typeof automationFrequencies)[number];

export type AutomationSchedule = {
	frequency: AutomationFrequency;
	/** HH:MM local time. */
	time: string;
	/** 0 = Sunday, set for weekly schedules. */
	weekday: number | null;
	/** 1–28, set for monthly schedules. */
	dayOfMonth: number | null;
	timezone: string;
};

export const DEFAULT_TIMEZONE = 'Europe/Istanbul';
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

type LocalParts = {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
	weekday: number;
};

function partsInTz(date: Date, timeZone: string): LocalParts {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			weekday: 'short',
			hourCycle: 'h23'
		})
			.formatToParts(date)
			.map((p) => [p.type, p.value])
	);
	return {
		year: Number(parts.year),
		month: Number(parts.month),
		day: Number(parts.day),
		hour: Number(parts.hour),
		minute: Number(parts.minute),
		second: Number(parts.second),
		weekday: WEEKDAYS.indexOf(parts.weekday as (typeof WEEKDAYS)[number])
	};
}

/** Offset (ms) of `timeZone` at the given instant: local wall time minus UTC. */
function offsetMs(date: Date, timeZone: string): number {
	const p = partsInTz(date, timeZone);
	return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - date.getTime();
}

/** Convert a local wall-clock time in `timeZone` to a UTC instant. */
function zonedToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	timeZone: string
): Date {
	const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
	// Two passes handle DST transitions: the offset at the guessed instant may differ from
	// the offset at the final instant.
	let offset = offsetMs(new Date(wall), timeZone);
	let utc = wall - offset;
	offset = offsetMs(new Date(utc), timeZone);
	utc = wall - offset;
	return new Date(utc);
}

function addLocalDays(year: number, month: number, day: number, delta: number) {
	const d = new Date(Date.UTC(year, month - 1, day + delta));
	return {
		year: d.getUTCFullYear(),
		month: d.getUTCMonth() + 1,
		day: d.getUTCDate()
	};
}

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidTimezone(value: string): boolean {
	if (!value || value.length > 64) return false;
	try {
		new Intl.DateTimeFormat('en', { timeZone: value });
		return true;
	} catch {
		return false;
	}
}

export function validateSchedule(s: AutomationSchedule): string | null {
	if (!automationFrequencies.includes(s.frequency)) return 'frequency';
	if (!TIME_RE.test(s.time)) return 'time';
	if (!isValidTimezone(s.timezone)) return 'timezone';
	if (
		s.frequency === 'weekly' &&
		(!Number.isInteger(s.weekday) || s.weekday! < 0 || s.weekday! > 6)
	)
		return 'weekday';
	if (
		s.frequency === 'monthly' &&
		(!Number.isInteger(s.dayOfMonth) || s.dayOfMonth! < 1 || s.dayOfMonth! > 28)
	)
		return 'dayOfMonth';
	return null;
}

/**
 * First occurrence strictly after `from` (UTC). Handles local DST rules via Intl.
 * Weekly uses 0 = Sunday; monthly days are capped at 28 by validation.
 */
export function nextRun(s: AutomationSchedule, from = new Date()): Date {
	const [hour, minute] = s.time.split(':').map(Number);
	const now = partsInTz(from, s.timezone);
	const make = (year: number, month: number, day: number) =>
		zonedToUtc(year, month, day, hour, minute, s.timezone);

	let candidate: Date;
	if (s.frequency === 'daily') {
		candidate = make(now.year, now.month, now.day);
		if (candidate <= from) {
			const d = addLocalDays(now.year, now.month, now.day, 1);
			candidate = make(d.year, d.month, d.day);
		}
	} else if (s.frequency === 'weekly') {
		const target = s.weekday ?? 1;
		const delta = (target - now.weekday + 7) % 7;
		let d = addLocalDays(now.year, now.month, now.day, delta);
		candidate = make(d.year, d.month, d.day);
		if (candidate <= from) {
			d = addLocalDays(d.year, d.month, d.day, 7);
			candidate = make(d.year, d.month, d.day);
		}
	} else {
		const wanted = s.dayOfMonth ?? 1;
		let day = Math.min(wanted, daysInMonth(now.year, now.month));
		candidate = make(now.year, now.month, day);
		if (candidate <= from) {
			const nextMonth = now.month === 12 ? 1 : now.month + 1;
			const year = now.month === 12 ? now.year + 1 : now.year;
			day = Math.min(wanted, daysInMonth(year, nextMonth));
			candidate = make(year, nextMonth, day);
		}
	}
	return candidate;
}
