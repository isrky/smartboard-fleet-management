import { describe, expect, it } from 'vitest';
import { parseAutomationForm } from './forms';

const school = '0b6f5d0e-7c61-4f4e-9d62-1b1c3c3f6a10';
const script = '5a0f7d44-2d1f-4b69-8a3e-0e7c4f2b9d11';

function fd(entries: Record<string, string>) {
	const f = new FormData();
	for (const [k, v] of Object.entries(entries)) f.append(k, v);
	return f;
}

const base = {
	name: 'Haftalık güncelleme',
	kind: 'apt_upgrade',
	targetKind: 'school',
	schoolId: school,
	frequency: 'weekly',
	time: '03:00',
	weekday: '1',
	packages: '',
	enabled: 'on'
};

describe('parseAutomationForm', () => {
	it('accepts a weekly school-wide apt upgrade', () => {
		const r = parseAutomationForm(fd(base));
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.value).toMatchObject({
			name: 'Haftalık güncelleme',
			kind: 'apt_upgrade',
			scope: { kind: 'school', schoolId: school },
			schedule: { frequency: 'weekly', time: '03:00', weekday: 1 },
			enabled: true
		});
		expect(r.value.args).toEqual({ packages: [] });
	});

	it('accepts a script and validates its id', () => {
		const r = parseAutomationForm(fd({ ...base, kind: 'run_script', scriptId: script }));
		expect(r.ok && r.value.args).toEqual({ scriptId: script });
		expect(parseAutomationForm(fd({ ...base, kind: 'run_script', scriptId: 'nope' })).ok).toBe(
			false
		);
	});

	it('rejects missing packages for apt install and invalid schedules', () => {
		expect(parseAutomationForm(fd({ ...base, kind: 'apt_install' })).ok).toBe(false);
		expect(parseAutomationForm(fd({ ...base, time: '25:00' })).ok).toBe(false);
		expect(parseAutomationForm(fd({ ...base, frequency: 'monthly', dayOfMonth: '29' })).ok).toBe(
			false
		);
	});

	it('rejects an unknown target scope and command', () => {
		expect(parseAutomationForm(fd({ ...base, targetKind: 'room' })).ok).toBe(false);
		expect(parseAutomationForm(fd({ ...base, kind: 'set_power_schedule' })).ok).toBe(false);
	});
});
