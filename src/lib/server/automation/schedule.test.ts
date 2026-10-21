import { describe, expect, it } from 'vitest';
import { nextRun, validateSchedule, type AutomationSchedule } from './schedule';

const base: AutomationSchedule = {
	frequency: 'weekly',
	time: '03:00',
	weekday: 1,
	dayOfMonth: null,
	timezone: 'Europe/Istanbul'
};

describe('nextRun', () => {
	it('finds the next daily occurrence in Europe/Istanbul', () => {
		const from = new Date('2026-10-20T10:00:00Z'); // Tuesday 13:00 local
		expect(nextRun({ ...base, frequency: 'daily', weekday: null }, from).toISOString()).toBe(
			'2026-10-21T00:00:00.000Z'
		);
	});

	it('finds the next weekly occurrence, including later today', () => {
		const from = new Date('2026-10-20T10:00:00Z');
		expect(nextRun(base, from).toISOString()).toBe('2026-10-26T00:00:00.000Z');

		const mondayEarly = new Date('2026-10-19T00:00:00Z'); // Monday 03:00 local
		expect(nextRun(base, new Date(mondayEarly.getTime() - 60_000)).toISOString()).toBe(
			'2026-10-19T00:00:00.000Z'
		);
	});

	it('finds the next monthly occurrence and rolls over the year', () => {
		const from = new Date('2026-12-20T10:00:00Z');
		expect(
			nextRun({ ...base, frequency: 'monthly', weekday: null, dayOfMonth: 1 }, from).toISOString()
		).toBe('2027-01-01T00:00:00.000Z');
	});

	it('is always in the future', () => {
		const from = new Date('2026-10-20T00:00:00Z');
		for (const frequency of ['daily', 'weekly', 'monthly'] as const) {
			expect(nextRun({ ...base, frequency, dayOfMonth: 1 }, from).getTime()).toBeGreaterThan(
				from.getTime()
			);
		}
	});
});

describe('validateSchedule', () => {
	it('accepts the supported shapes', () => {
		expect(validateSchedule(base)).toBeNull();
		expect(
			validateSchedule({ ...base, frequency: 'monthly', weekday: null, dayOfMonth: 28 })
		).toBeNull();
	});

	it('rejects bad times, weekdays and months', () => {
		expect(validateSchedule({ ...base, time: '24:00' })).toBe('time');
		expect(validateSchedule({ ...base, weekday: 7 })).toBe('weekday');
		expect(validateSchedule({ ...base, frequency: 'monthly', dayOfMonth: 29 })).toBe('dayOfMonth');
		expect(validateSchedule({ ...base, timezone: 'Mars/Olympus' })).toBe('timezone');
	});
});
