import { describe, expect, it } from 'vitest';
import {
	compareVersions,
	evaluateBoard,
	maxVersion,
	parsePackageList,
	remediationPlan,
	summarize,
	type PolicyRules
} from './compliance';
import { parsePolicyForm } from './policy-form';
import { normalizeBody, parseScriptForm, starterScripts } from './script-form';

describe('compareVersions', () => {
	it('orders ETAP releases numerically', () => {
		expect(compareVersions('23.2', '23.4')).toBe(-1);
		expect(compareVersions('23.4', '23.2')).toBe(1);
		expect(compareVersions('23.4', '23.4')).toBe(0);
		expect(compareVersions('23.10', '23.4')).toBe(1);
		expect(compareVersions('23.4', '23.4.1')).toBe(-1);
		expect(compareVersions('0.1.0', '0.2.0')).toBe(-1);
	});

	it('follows dpkg rules for revisions, epochs and tilde', () => {
		expect(compareVersions('7.4.7-1', '7.4.7-1+deb12u5')).toBe(-1);
		expect(compareVersions('128.3.0esr-1', '128.4.0esr-1')).toBe(-1);
		expect(compareVersions('1:1.0', '2.0')).toBe(1);
		expect(compareVersions('1.0~rc1', '1.0')).toBe(-1);
		expect(compareVersions('1.0~rc1', '1.0~rc2')).toBe(-1);
		expect(compareVersions('1.0a', '1.0')).toBe(1);
		expect(compareVersions('1.0+b1', '1.0a')).toBe(1);
		expect(compareVersions('01.2', '1.2')).toBe(0);
	});

	it('finds the highest version', () => {
		expect(maxVersion(['23.2', null, '23.4', '23.3'])).toBe('23.4');
		expect(maxVersion([])).toBeNull();
	});
});

describe('evaluateBoard', () => {
	const rules: PolicyRules = {
		required: ['eta-register', 'firefox-esr'],
		forbidden: ['gimp', 'steam'],
		targetEtapVersion: '23.4'
	};

	it('flags missing, forbidden and outdated boards', () => {
		const f = evaluateBoard(rules, {
			deviceId: 'a',
			etapVersion: '23.2',
			installed: ['firefox-esr', 'gimp', 'vlc']
		});
		expect(f.missing).toEqual(['eta-register']);
		expect(f.forbiddenPresent).toEqual(['gimp']);
		expect(f.belowTarget).toBe(true);
		expect(f.compliant).toBe(false);
	});

	it('accepts a compliant board and treats unknown ETAP separately', () => {
		const ok = evaluateBoard(rules, {
			deviceId: 'b',
			etapVersion: '23.4',
			installed: ['eta-register', 'firefox-esr']
		});
		expect(ok.compliant).toBe(true);
		const unknown = evaluateBoard(rules, {
			deviceId: 'c',
			etapVersion: null,
			installed: ['eta-register', 'firefox-esr']
		});
		expect(unknown.belowTarget).toBe(false);
		expect(unknown.etapUnknown).toBe(true);
		expect(unknown.compliant).toBe(true);
	});

	it('summarizes and plans remediation', () => {
		const findings = [
			evaluateBoard(rules, { deviceId: 'a', etapVersion: '23.2', installed: ['gimp'] }),
			evaluateBoard(rules, {
				deviceId: 'b',
				etapVersion: '23.4',
				installed: ['eta-register', 'firefox-esr']
			}),
			evaluateBoard(rules, {
				deviceId: 'c',
				etapVersion: '23.4',
				installed: ['eta-register', 'steam', 'firefox-esr']
			})
		];
		expect(summarize(findings)).toEqual({
			boards: 3,
			compliant: 1,
			missingRequired: 1,
			forbiddenPresent: 2,
			belowTarget: 1,
			etapUnknown: 0
		});
		expect(remediationPlan(findings)).toEqual({
			install: { packages: ['eta-register', 'firefox-esr'], deviceIds: ['a'] },
			remove: { packages: ['gimp', 'steam'], deviceIds: ['a', 'c'] },
			upgrade: { deviceIds: ['a'] }
		});
		expect(remediationPlan([findings[1]])).toEqual({ install: null, remove: null, upgrade: null });
	});
});

describe('parsePackageList', () => {
	it('splits, dedupes and validates names', () => {
		expect(parsePackageList('vlc, gimp\nVLC  libreoffice-calc;;bad_name')).toEqual({
			packages: ['gimp', 'libreoffice-calc', 'vlc'],
			invalid: ['bad_name']
		});
	});
});

function form(values: Record<string, string>) {
	const f = new FormData();
	for (const [k, v] of Object.entries(values)) f.set(k, v);
	return f;
}

describe('parsePolicyForm', () => {
	it('parses a school policy', () => {
		const r = parsePolicyForm(
			form({
				name: ' Temel paketler ',
				scope: 'school',
				schoolId: '0b5b3f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
				groupId: '0b5b3f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5c',
				required: 'eta-register firefox-esr',
				forbidden: '',
				targetEtapVersion: '23.4',
				enabled: 'on'
			})
		);
		expect(r).toEqual({
			ok: true,
			value: {
				name: 'Temel paketler',
				scope: 'school',
				schoolId: '0b5b3f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
				groupId: null,
				required: ['eta-register', 'firefox-esr'],
				forbidden: [],
				targetEtapVersion: '23.4',
				enabled: true
			}
		});
	});

	it('rejects overlaps, empty rules and bad targets', () => {
		expect(
			parsePolicyForm(form({ name: 'x', scope: 'global', required: 'vlc', forbidden: 'vlc' }))
		).toMatchObject({
			ok: false,
			error: 'overlap'
		});
		expect(parsePolicyForm(form({ name: 'x', scope: 'global' }))).toMatchObject({
			ok: false,
			error: 'empty_rules'
		});
		expect(
			parsePolicyForm(form({ name: 'x', scope: 'global', targetEtapVersion: 'latest' }))
		).toMatchObject({
			ok: false,
			error: 'target'
		});
		expect(parsePolicyForm(form({ name: 'x', scope: 'school', required: 'vlc' }))).toMatchObject({
			ok: false,
			error: 'school'
		});
	});
});

describe('script form', () => {
	it('normalizes line endings so the signed digest matches what runs', () => {
		expect(normalizeBody('echo a\r\necho b')).toBe('echo a\necho b\n');
		const r = parseScriptForm(
			form({
				name: 'x',
				description: '',
				interpreter: 'bash',
				timeoutSec: '60',
				body: '#!/bin/bash\r\nls'
			})
		);
		expect(r).toEqual({
			ok: true,
			value: {
				name: 'x',
				description: null,
				interpreter: 'bash',
				timeoutSec: 60,
				body: '#!/bin/bash\nls\n'
			}
		});
	});

	it('validates interpreter and timeout', () => {
		const base = { name: 'x', body: 'ls', timeoutSec: '60' };
		expect(parseScriptForm(form({ ...base, interpreter: 'sh' }))).toEqual({
			ok: false,
			error: 'interpreter'
		});
		expect(parseScriptForm(form({ ...base, interpreter: 'bash', timeoutSec: '0' }))).toEqual({
			ok: false,
			error: 'timeout'
		});
	});

	it('ships valid starter scripts', () => {
		expect(starterScripts).toHaveLength(3);
		for (const s of starterScripts) {
			expect(s.body.endsWith('\n')).toBe(true);
			expect(s.body).not.toContain('\r');
		}
	});
});
