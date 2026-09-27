import { describe, expect, it } from 'vitest';
import { defaultGrid, scheduleFromGrid } from '$lib/components/alerts/schedule';
import { isTimezone, parseScheduleForm } from './forms';

const school = '0b6f5d0e-7c61-4f4e-9d62-1b1c3c3f6a10';

function fd(entries: Record<string, string>) {
	const f = new FormData();
	for (const [k, v] of Object.entries(entries)) f.append(k, v);
	return f;
}

const valid = JSON.stringify(
	scheduleFromGrid(defaultGrid(), {
		timezone: 'Europe/Istanbul',
		holidays: ['2026-10-29'],
		enabled: true
	})
);

describe('parseScheduleForm', () => {
	it('accepts a school-scoped schedule and mirrors enabled into the payload', () => {
		const r = parseScheduleForm(
			fd({ name: 'Atatürk Lisesi mesai', scope: 'school', schoolId: school, schedule: valid })
		);
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.value.scope).toEqual({ kind: 'school', schoolId: school, groupId: null });
			expect(r.value.enabled).toBe(false);
			expect(r.value.schedule.enabled).toBe(false);
			expect(r.value.schedule.days).toHaveLength(7);
		}
	});

	it('requires the target id for school/group scopes', () => {
		const r = parseScheduleForm(fd({ name: 'x', scope: 'group', groupId: '', schedule: valid }));
		expect(r.ok).toBe(false);
		expect(!r.ok && r.errors.groupId).toBe('required');
	});

	it('rejects bad JSON, bad timezones and inverted times', () => {
		expect(parseScheduleForm(fd({ name: 'x', scope: 'global', schedule: '{' })).ok).toBe(false);
		const badTz = JSON.stringify({ ...JSON.parse(valid), timezone: 'Mars/Olympus' });
		const r = parseScheduleForm(fd({ name: 'x', scope: 'global', schedule: badTz }));
		expect(!r.ok && r.errors.timezone).toBe('invalid');
		const grid = defaultGrid();
		grid[0] = { weekday: 1, closed: false, on: '18:00', off: '08:00' };
		const inverted = JSON.stringify(
			scheduleFromGrid(grid, { timezone: 'Europe/Istanbul', holidays: [], enabled: true })
		);
		const r2 = parseScheduleForm(fd({ name: 'x', scope: 'global', schedule: inverted }));
		expect(!r2.ok && r2.errors.days).toBe('invalid');
	});

	it('knows real IANA timezones', () => {
		expect(isTimezone('Europe/Istanbul')).toBe(true);
		expect(isTimezone('')).toBe(false);
	});
});
