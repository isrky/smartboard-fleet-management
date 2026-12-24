// Pure helpers shared by the power-schedule editor (browser) and the /schedules actions (server).
// Weekly grid rows are Monday-first, matching the Turkish week; PowerSchedule uses 0 = Sunday.
import type { PowerSchedule } from '../../protocol';

export type DayRow = {
	/** 0 = Sunday … 6 = Saturday (same as PowerSchedule.days[].weekday) */
	weekday: number;
	/** No power action at all that day (board is left alone). */
	closed: boolean;
	/** "HH:MM" or "" */
	on: string;
	off: string;
};

/** Display order: Monday → Sunday. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isTime(v: string): boolean {
	return TIME.test(v);
}

export function isIsoDate(v: string): boolean {
	if (!ISO_DATE.test(v)) return false;
	const d = new Date(`${v}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Typical Turkish school day: weekdays 07:45–17:30, weekend closed. */
export function defaultGrid(): DayRow[] {
	return WEEK_ORDER.map((weekday) =>
		weekday === 0 || weekday === 6
			? { weekday, closed: true, on: '', off: '' }
			: { weekday, closed: false, on: '07:45', off: '17:30' }
	);
}

export function gridFromSchedule(s: PowerSchedule | null | undefined): DayRow[] {
	if (!s) return defaultGrid();
	return WEEK_ORDER.map((weekday) => {
		const d = s.days.find((x) => x.weekday === weekday);
		if (!d || (d.on == null && d.off == null)) return { weekday, closed: true, on: '', off: '' };
		return { weekday, closed: false, on: d.on ?? '', off: d.off ?? '' };
	});
}

export function scheduleFromGrid(
	grid: DayRow[],
	opts: { timezone: string; holidays: string[]; enabled: boolean }
): PowerSchedule {
	return {
		enabled: opts.enabled,
		timezone: opts.timezone,
		days: WEEK_ORDER.map((weekday) => {
			const row = grid.find((r) => r.weekday === weekday);
			if (!row || row.closed) return { weekday, on: null, off: null };
			return { weekday, on: row.on || null, off: row.off || null };
		}),
		holidays: normalizeHolidays(opts.holidays)
	};
}

export type GridProblem = { weekday: number; problem: 'missing' | 'format' | 'order' };

/** Rows that would produce a surprising schedule. Empty array = OK. */
export function gridProblems(grid: DayRow[]): GridProblem[] {
	const out: GridProblem[] = [];
	for (const r of grid) {
		if (r.closed) continue;
		if (!r.on && !r.off) out.push({ weekday: r.weekday, problem: 'missing' });
		else if ((r.on && !isTime(r.on)) || (r.off && !isTime(r.off)))
			out.push({ weekday: r.weekday, problem: 'format' });
		else if (r.on && r.off && r.on >= r.off) out.push({ weekday: r.weekday, problem: 'order' });
	}
	return out;
}

/** Sorted, de-duplicated, valid ISO dates only. */
export function normalizeHolidays(dates: Iterable<string>): string[] {
	return [...new Set([...dates].filter(isIsoDate))].sort();
}

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

export type HolidayId =
	'republic' | 'new_year' | 'sovereignty' | 'labour' | 'youth' | 'democracy' | 'victory';

/** School year that contains `date` — it starts in September. Returns the starting calendar year. */
export function schoolYearOf(date: Date): number {
	return date.getMonth() >= 8 ? date.getFullYear() : date.getFullYear() - 1;
}

/**
 * Fixed-date national holidays falling in the school year that starts in September of `startYear`.
 * Religious holidays (Ramazan/Kurban Bayramı) move every year and are left to the operator.
 */
export function nationalHolidays(startYear: number): { id: HolidayId; date: string }[] {
	const y1 = startYear;
	const y2 = startYear + 1;
	return [
		{ id: 'republic', date: `${y1}-10-29` },
		{ id: 'new_year', date: `${y2}-01-01` },
		{ id: 'sovereignty', date: `${y2}-04-23` },
		{ id: 'labour', date: `${y2}-05-01` },
		{ id: 'youth', date: `${y2}-05-19` },
		{ id: 'democracy', date: `${y2}-07-15` },
		{ id: 'victory', date: `${y2}-08-30` }
	];
}

export const MAX_RANGE_DAYS = 62;

/** Inclusive list of ISO dates between `from` and `to`. Empty when invalid, reversed or too long. */
export function expandRange(from: string, to: string): string[] {
	if (!isIsoDate(from) || !isIsoDate(to) || from > to) return [];
	const out: string[] = [];
	const d = new Date(`${from}T00:00:00Z`);
	const end = new Date(`${to}T00:00:00Z`).getTime();
	while (d.getTime() <= end) {
		out.push(d.toISOString().slice(0, 10));
		if (out.length > MAX_RANGE_DAYS) return [];
		d.setUTCDate(d.getUTCDate() + 1);
	}
	return out;
}

/** Weekday (0 = Sunday) of an ISO date, independent of the local timezone. */
export function weekdayOf(iso: string): number {
	return new Date(`${iso}T00:00:00Z`).getUTCDay();
}
