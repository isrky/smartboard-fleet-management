import { describe, expect, it } from 'vitest';
import { parseChannelForm, parseRuleForm, readChannelConfig, splitRecipients } from './forms';

function fd(entries: [string, string][]) {
	const f = new FormData();
	for (const [k, v] of entries) f.append(k, v);
	return f;
}

const school = '0b6f5d0e-7c61-4f4e-9d62-1b1c3c3f6a10';
const ch1 = '5a0f7d44-2d1f-4b69-8a3e-0e7c4f2b9d11';

describe('parseRuleForm', () => {
	it('accepts a CPU rule with duration and channels', () => {
		const r = parseRuleForm(
			fd([
				['name', ' Sürekli yüksek CPU '],
				['kind', 'cpu_high'],
				['threshold', '95'],
				['durationMin', '15'],
				['severity', 'warning'],
				['schoolId', school],
				['channelIds', ch1],
				['enabled', 'on']
			])
		);
		expect(r).toEqual({
			ok: true,
			value: {
				name: 'Sürekli yüksek CPU',
				kind: 'cpu_high',
				threshold: 95,
				durationMin: 15,
				severity: 'warning',
				schoolId: school,
				channelIds: [ch1],
				enabled: true
			}
		});
	});

	it('uses defaults for fields the kind ignores and empty school = all schools', () => {
		const r = parseRuleForm(
			fd([
				['name', 'Yasaklı paket'],
				['kind', 'forbidden_package'],
				['threshold', 'garbage'],
				['severity', 'critical'],
				['schoolId', '']
			])
		);
		expect(r.ok && r.value).toMatchObject({
			threshold: 0,
			durationMin: 5,
			schoolId: null,
			enabled: false
		});
	});

	it('rejects out-of-range thresholds per kind', () => {
		const r = parseRuleForm(
			fd([
				['name', 'Disk'],
				['kind', 'disk_high'],
				['threshold', '140'],
				['severity', 'warning']
			])
		);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.errors.threshold).toBeTruthy();
	});

	it('rejects unknown kinds and bad ids', () => {
		const r = parseRuleForm(
			fd([
				['name', 'x'],
				['kind', 'rm_rf'],
				['threshold', '1'],
				['durationMin', '1'],
				['severity', 'warning'],
				['channelIds', 'not-a-uuid']
			])
		);
		expect(r.ok).toBe(false);
		expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['channelIds', 'kind']);
	});
});

describe('parseChannelForm', () => {
	it('parses an email channel with a messy recipient list', () => {
		expect(splitRecipients('BT@okul.k12.tr, mudur@okul.k12.tr;\nbt@okul.k12.tr')).toEqual([
			'bt@okul.k12.tr',
			'mudur@okul.k12.tr'
		]);
		const r = parseChannelForm(
			fd([
				['name', 'BT e-posta grubu'],
				['kind', 'email'],
				['to', 'bt@okul.k12.tr mudur@okul.k12.tr'],
				['enabled', 'on']
			])
		);
		expect(r).toEqual({
			ok: true,
			value: {
				name: 'BT e-posta grubu',
				enabled: true,
				kind: 'email',
				config: { to: ['bt@okul.k12.tr', 'mudur@okul.k12.tr'] }
			}
		});
	});

	it('validates telegram chat ids and webhook urls', () => {
		expect(
			parseChannelForm(
				fd([
					['name', 'T'],
					['kind', 'telegram'],
					['chatId', '-1001234567']
				])
			).ok
		).toBe(true);
		expect(
			parseChannelForm(
				fd([
					['name', 'T'],
					['kind', 'telegram'],
					['chatId', 'hello world']
				])
			).ok
		).toBe(false);
		expect(
			parseChannelForm(
				fd([
					['name', 'W'],
					['kind', 'webhook'],
					['url', 'https://hooks.example.org/x']
				])
			).ok
		).toBe(true);
		expect(
			parseChannelForm(
				fd([
					['name', 'W'],
					['kind', 'webhook'],
					['url', 'javascript:alert(1)']
				])
			).ok
		).toBe(false);
		expect(
			parseChannelForm(
				fd([
					['name', 'E'],
					['kind', 'email'],
					['to', 'not-an-email']
				])
			).ok
		).toBe(false);
	});

	it('reads stored configs defensively', () => {
		expect(readChannelConfig('email', { to: ['a@b.tr', 3] })).toEqual({
			to: ['a@b.tr'],
			chatId: '',
			url: ''
		});
		expect(readChannelConfig('telegram', { chatId: -42 }).chatId).toBe('-42');
		expect(readChannelConfig('webhook', { url: 5 }).url).toBe('');
	});
});
