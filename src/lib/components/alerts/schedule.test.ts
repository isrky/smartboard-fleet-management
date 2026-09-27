import { describe, expect, it } from 'vitest';
import {
	defaultGrid,
	expandRange,
	gridFromSchedule,
	gridProblems,
	isIsoDate,
	nationalHolidays,
	normalizeHolidays,
	scheduleFromGrid,
	schoolYearOf,
	WEEK_ORDER,
	weekdayOf
} from './schedule';
import { powerSchedule } from '$lib/protocol';

describe('weekly grid <-> PowerSchedule', () => {
	it('orders rows Monday first', () => {
		expect(defaultGrid().map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0]);
		expect(WEEK_ORDER[0]).toBe(1);
	});

	it('round-trips through the protocol schema', () => {
		const grid = defaultGrid();
		grid[2] = { weekday: 3, closed: false, on: '', off: '13:00' }; // Wednesday: off only
		const s = scheduleFromGrid(grid, {
			timezone: 'Europe/Istanbul',
			holidays: ['2026-10-29', 'bad', '2026-10-29', '2026-01-01'],
			enabled: true
		});
		expect(powerSchedule.safeParse(s).success).toBe(true);
		expect(s.holidays).toEqual(['2026-01-01', '2026-10-29']);
		expect(s.days.find((d) => d.weekday === 0)).toEqual({ weekday: 0, on: null, off: null });
		expect(s.days.find((d) => d.weekday === 3)).toEqual({ weekday: 3, on: null, off: '13:00' });
		expect(gridFromSchedule(s)).toEqual(grid);
	});

	it('falls back to defaults and treats missing days as closed', () => {
		expect(gridFromSchedule(null)).toEqual(defaultGrid());
		const g = gridFromSchedule({
			enabled: true,
			timezone: 'UTC',
			days: [{ weekday: 1, on: '08:00', off: '16:00' }],
			holidays: []
		});
		expect(g[0]).toEqual({ weekday: 1, closed: false, on: '08:00', off: '16:00' });
		expect(g.slice(1).every((r) => r.closed)).toBe(true);
	});

	it('reports problems', () => {
		expect(gridProblems(defaultGrid())).toEqual([]);
		expect(
			gridProblems([
				{ weekday: 1, closed: false, on: '', off: '' },
				{ weekday: 2, closed: false, on: '18:00', off: '08:00' },
				{ weekday: 3, closed: false, on: '25:00', off: '' },
				{ weekday: 4, closed: true, on: '', off: '' }
			])
		).toEqual([
			{ weekday: 1, problem: 'missing' },
			{ weekday: 2, problem: 'order' },
			{ weekday: 3, problem: 'format' }
		]);
	});
});

describe('holidays', () => {
	it('picks the school year that starts in September', () => {
		expect(schoolYearOf(new Date(2026, 8, 1))).toBe(2026);
		expect(schoolYearOf(new Date(2027, 5, 10))).toBe(2026);
		expect(schoolYearOf(new Date(2026, 7, 31))).toBe(2025);
	});

	it('lists the fixed national holidays of a school year', () => {
		const h = nationalHolidays(2026);
		expect(h.map((x) => x.date)).toEqual([
			'2026-10-29',
			'2027-01-01',
			'2027-04-23',
			'2027-05-01',
			'2027-05-19',
			'2027-07-15',
			'2027-08-30'
		]);
		expect(h.every((x) => isIsoDate(x.date))).toBe(true);
	});

	it('expands a semester break into dates', () => {
		const d = expandRange('2027-01-25', '2027-02-05');
		expect(d).toHaveLength(12);
		expect(d[0]).toBe('2027-01-25');
		expect(d.at(-1)).toBe('2027-02-05');
		expect(expandRange('2027-02-27', '2027-03-01')).toEqual([
			'2027-02-27',
			'2027-02-28',
			'2027-03-01'
		]);
		expect(expandRange('2027-02-05', '2027-01-25')).toEqual([]);
		expect(expandRange('2027-01-01', '2027-12-31')).toEqual([]);
		expect(expandRange('nope', '2027-01-01')).toEqual([]);
	});

	it('validates and normalizes dates', () => {
		expect(isIsoDate('2027-02-29')).toBe(false);
		expect(isIsoDate('2028-02-29')).toBe(true);
		expect(normalizeHolidays(['2027-05-01', '2027-01-01', '2027-05-01'])).toEqual([
			'2027-01-01',
			'2027-05-01'
		]);
		expect(weekdayOf('2026-10-29')).toBe(4); // Thursday
	});
});
