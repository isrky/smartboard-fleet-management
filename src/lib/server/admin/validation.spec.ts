import { describe, expect, it } from 'vitest';
import {
	bearerMatches,
	checkReleaseFile,
	ciReleasesToPrune,
	detectReleaseKind,
	formatFingerprint,
	guardAccountChange,
	installCommand,
	MAX_RELEASE_BYTES,
	parseAccessForm,
	parseAgentSettingsForm,
	parseCiReleaseMeta,
	parseLocale,
	parseNewUserForm,
	parseSchools,
	parseTokenForm,
	releaseFileName,
	validatePassword,
	validateVersion
} from './validation';

const SCHOOL = '3f2b7f4e-8c1a-4d2e-9b3a-1c2d3e4f5a6b';
const SCHOOL2 = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

function fd(entries: [string, string][]) {
	const f = new FormData();
	for (const [k, v] of entries) f.append(k, v);
	return f;
}

describe('parseNewUserForm', () => {
	const base: [string, string][] = [
		['name', 'Ayşe Yılmaz'],
		['email', ' Ayse.Yilmaz@Okul.k12.tr '],
		['role', 'technician'],
		['schoolIds', SCHOOL],
		['password', 'tahta-2024!']
	];

	it('accepts a valid technician and normalises the email', () => {
		const r = parseNewUserForm(fd(base));
		expect(r).toEqual({
			ok: true,
			value: {
				name: 'Ayşe Yılmaz',
				email: 'ayse.yilmaz@okul.k12.tr',
				role: 'technician',
				schoolIds: [SCHOOL],
				password: 'tahta-2024!'
			}
		});
	});

	it('rejects bad name, email, role and short password', () => {
		const set = (k: string, v: string) => fd(base.map(([bk, bv]) => [bk, bk === k ? v : bv]));
		expect(parseNewUserForm(set('name', 'A'))).toEqual({ ok: false, error: 'invalid_name' });
		expect(parseNewUserForm(set('email', 'not-an-email'))).toEqual({
			ok: false,
			error: 'invalid_email'
		});
		expect(parseNewUserForm(set('role', 'root'))).toEqual({ ok: false, error: 'invalid_role' });
		expect(parseNewUserForm(set('password', 'short'))).toEqual({
			ok: false,
			error: 'invalid_password'
		});
	});

	it('requires at least one school for non-superadmins', () => {
		const noSchool = base.filter(([k]) => k !== 'schoolIds');
		expect(parseNewUserForm(fd(noSchool))).toEqual({ ok: false, error: 'invalid_schools' });
		const sa = parseNewUserForm(fd(noSchool.map(([k, v]) => [k, k === 'role' ? 'superadmin' : v])));
		expect(sa.ok && sa.value.schoolIds).toEqual([]);
	});
});

describe('parseSchools', () => {
	it('dedupes, rejects non-uuids and ignores schools for superadmins', () => {
		expect(parseSchools([SCHOOL, SCHOOL, SCHOOL2], 'viewer')).toEqual({
			ok: true,
			value: [SCHOOL, SCHOOL2]
		});
		expect(parseSchools(['x'], 'viewer')).toEqual({ ok: false, error: 'invalid_schools' });
		expect(parseSchools([SCHOOL], 'superadmin')).toEqual({ ok: true, value: [] });
	});
});

describe('parseAccessForm', () => {
	it('parses role + schools', () => {
		const r = parseAccessForm(
			fd([
				['userId', 'u1'],
				['role', 'school_admin'],
				['schoolIds', SCHOOL]
			])
		);
		expect(r).toEqual({
			ok: true,
			value: { userId: 'u1', role: 'school_admin', schoolIds: [SCHOOL] }
		});
		expect(parseAccessForm(fd([['role', 'viewer']]))).toEqual({ ok: false, error: 'not_found' });
	});
});

describe('guardAccountChange', () => {
	it('blocks self demotion and self lock', () => {
		const g = {
			actorId: 'a',
			targetId: 'a',
			targetRole: 'superadmin' as const,
			superadminCount: 3
		};
		expect(guardAccountChange({ ...g, nextRole: 'viewer' })).toBe('self_change');
		expect(guardAccountChange({ ...g, nextRole: null })).toBe('self_change');
		expect(guardAccountChange({ ...g, nextRole: 'superadmin' })).toBeNull();
	});

	it('keeps the last superadmin', () => {
		const g = { actorId: 'a', targetId: 'b', targetRole: 'superadmin' as const };
		expect(guardAccountChange({ ...g, nextRole: 'technician', superadminCount: 1 })).toBe(
			'last_superadmin'
		);
		expect(guardAccountChange({ ...g, nextRole: null, superadminCount: 1 })).toBe(
			'last_superadmin'
		);
		expect(guardAccountChange({ ...g, nextRole: 'technician', superadminCount: 2 })).toBeNull();
		expect(
			guardAccountChange({
				actorId: 'a',
				targetId: 'b',
				targetRole: 'viewer',
				nextRole: null,
				superadminCount: 1
			})
		).toBeNull();
	});
});

describe('passwords and locale', () => {
	it('enforces length bounds', () => {
		expect(validatePassword('1234567').ok).toBe(false);
		expect(validatePassword('12345678').ok).toBe(true);
		expect(validatePassword('x'.repeat(129)).ok).toBe(false);
	});
	it('accepts tr/en only', () => {
		expect(parseLocale('tr').ok).toBe(true);
		expect(parseLocale('de').ok).toBe(false);
	});
});

describe('parseTokenForm', () => {
	const now = Date.UTC(2026, 8, 1);
	it('builds expiry from the option', () => {
		const r = parseTokenForm(
			fd([
				['schoolId', SCHOOL],
				['roomId', ''],
				['label', 'A Blok kurulum'],
				['maxUses', '12'],
				['expiry', '7d']
			]),
			now
		);
		expect(r).toEqual({
			ok: true,
			value: {
				schoolId: SCHOOL,
				roomId: null,
				label: 'A Blok kurulum',
				maxUses: 12,
				expiresAt: new Date(now + 7 * 86_400_000)
			}
		});
	});
	it('rejects invalid input', () => {
		const good: [string, string][] = [
			['schoolId', SCHOOL],
			['label', 'x'],
			['maxUses', '1'],
			['expiry', '1d']
		];
		const set = (k: string, v: string) => fd([...good.filter(([gk]) => gk !== k), [k, v]]);
		expect(parseTokenForm(set('schoolId', 'nope'))).toEqual({ ok: false, error: 'invalid_school' });
		expect(parseTokenForm(set('roomId', 'nope'))).toEqual({ ok: false, error: 'invalid_room' });
		expect(parseTokenForm(set('label', ''))).toEqual({ ok: false, error: 'invalid_label' });
		expect(parseTokenForm(set('maxUses', '0'))).toEqual({ ok: false, error: 'invalid_max_uses' });
		expect(parseTokenForm(set('maxUses', '2.5'))).toEqual({ ok: false, error: 'invalid_max_uses' });
		expect(parseTokenForm(set('expiry', '365d'))).toEqual({ ok: false, error: 'invalid_expiry' });
		expect(parseTokenForm(set('expiry', 'toString'))).toEqual({
			ok: false,
			error: 'invalid_expiry'
		});
	});
	it('builds the board one-liner', () => {
		expect(installCommand('https://tahta.example.org/', 'TOK')).toBe(
			'wget -qO /tmp/etap-agent.deb https://tahta.example.org/api/agent/releases/latest && sudo apt install -y /tmp/etap-agent.deb && sudo etap-agent enroll --server https://tahta.example.org --token TOK'
		);
	});
});

describe('parseAgentSettingsForm', () => {
	it('enforces interval bounds', () => {
		const good: [string, string][] = [
			['heartbeatSec', '30'],
			['telemetrySec', '60'],
			['inventorySec', '21600']
		];
		expect(parseAgentSettingsForm(fd([...good, ['remoteConsentRequired', 'on']]))).toEqual({
			ok: true,
			value: {
				heartbeatSec: 30,
				telemetrySec: 60,
				inventorySec: 21600,
				remoteConsentRequired: true
			}
		});
		expect(parseAgentSettingsForm(fd(good))).toMatchObject({
			ok: true,
			value: { remoteConsentRequired: false }
		});
		expect(parseAgentSettingsForm(fd([['heartbeatSec', '5'], ...good.slice(1)]))).toEqual({
			ok: false,
			error: 'invalid_heartbeat'
		});
		expect(parseAgentSettingsForm(fd([good[0], ['telemetrySec', '99999'], good[2]]))).toEqual({
			ok: false,
			error: 'invalid_telemetry'
		});
		expect(parseAgentSettingsForm(fd([good[0], good[1], ['inventorySec', '60']]))).toEqual({
			ok: false,
			error: 'invalid_inventory'
		});
	});
});

describe('releases', () => {
	it('validates versions', () => {
		for (const v of ['1.0.0', '2.13.4-rc.1', '1.2.3+etap23', '0.2.0-ci.42.ab12cd3'])
			expect(validateVersion(v).ok).toBe(true);
		for (const v of ['latest', '1.0', 'v1.0.0', '1.0.0/../x', ''])
			expect(validateVersion(v).ok).toBe(false);
	});
	it('detects .deb and ELF by magic bytes', () => {
		const deb = new TextEncoder().encode('!<arch>\ndebian-binary   1234');
		const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
		expect(detectReleaseKind(deb)).toBe('deb');
		expect(detectReleaseKind(elf)).toBe('binary');
		expect(detectReleaseKind(new TextEncoder().encode('#!/bin/sh'))).toBeNull();
		expect(checkReleaseFile(0, deb)).toEqual({ ok: false, error: 'file_missing' });
		expect(checkReleaseFile(MAX_RELEASE_BYTES + 1, deb)).toEqual({
			ok: false,
			error: 'file_too_large'
		});
		expect(checkReleaseFile(10, new Uint8Array([1, 2]))).toEqual({ ok: false, error: 'file_type' });
		expect(checkReleaseFile(10, elf)).toEqual({ ok: true, value: 'binary' });
	});
	it('names files from the version only', () => {
		expect(releaseFileName('1.2.3', 'deb')).toBe('etap-agent_1.2.3.deb');
		expect(releaseFileName('1.2.3+etap', 'binary')).toBe('etap-agent_1.2.3+etap');
	});
	it('formats fingerprints', () => {
		expect(formatFingerprint('0123456789abcdef'.repeat(4))).toBe(
			'0123:4567:89ab:cdef:0123:4567:89ab:cdef'
		);
	});

	it('checks the CI bearer token', () => {
		expect(bearerMatches('Bearer s3cret', 's3cret')).toBe(true);
		expect(bearerMatches('Bearer s3cre', 's3cret')).toBe(false);
		expect(bearerMatches('Bearer s3cretX', 's3cret')).toBe(false);
		expect(bearerMatches('s3cret', 's3cret')).toBe(false);
		expect(bearerMatches(null, 's3cret')).toBe(false);
		expect(bearerMatches('Bearer ', '')).toBe(false);
	});
	it('parses CI metadata and keeps links on github.com', () => {
		const sha = 'ab12cd3'.padEnd(40, '0');
		expect(
			parseCiReleaseMeta(
				fd([
					['channel', 'ci'],
					['commit', sha.toUpperCase()],
					['repo', 'https://github.com/isrky/smartboard-fleet-management/'],
					['run_url', 'https://github.com/isrky/smartboard-fleet-management/actions/runs/1']
				])
			)
		).toEqual({
			ok: true,
			value: {
				channel: 'ci',
				commitSha: sha,
				repoUrl: 'https://github.com/isrky/smartboard-fleet-management',
				runUrl: 'https://github.com/isrky/smartboard-fleet-management/actions/runs/1'
			}
		});
		expect(parseCiReleaseMeta(fd([])).ok).toBe(true);
		expect(parseCiReleaseMeta(fd([['channel', 'beta']]))).toEqual({
			ok: false,
			error: 'invalid_channel'
		});
		expect(parseCiReleaseMeta(fd([['commit', 'xyz']]))).toEqual({
			ok: false,
			error: 'invalid_commit'
		});
		expect(parseCiReleaseMeta(fd([['repo', 'https://evil.example/x/y']]))).toEqual({
			ok: false,
			error: 'invalid_repo'
		});
		expect(parseCiReleaseMeta(fd([['run_url', 'javascript:alert(1)']]))).toEqual({
			ok: false,
			error: 'invalid_run_url'
		});
	});
	it('prunes old CI builds but never stable or running ones', () => {
		const rows = [
			{ version: '0.3.0-ci.5.a', channel: 'ci' },
			{ version: '0.2.0', channel: 'stable' },
			{ version: '0.3.0-ci.4.a', channel: 'ci' },
			{ version: '0.3.0-ci.3.a', channel: 'ci' },
			{ version: '0.1.0', channel: 'stable' },
			{ version: '0.3.0-ci.2.a', channel: 'ci' }
		];
		expect(ciReleasesToPrune(rows, new Set(['0.3.0-ci.3.a']), 2)).toEqual(['0.3.0-ci.2.a']);
		expect(ciReleasesToPrune(rows, new Set(), 10)).toEqual([]);
	});
});
