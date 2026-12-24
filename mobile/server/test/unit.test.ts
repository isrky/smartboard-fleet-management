// Pure helpers: no database needed.
import './setup';
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alertKindList } from '../../../src/lib/components/alerts/rule-kinds';
import { AttemptLimiter } from '../limiter';
import { evaluateRule, type DeviceFacts } from '../../../src/lib/server/core/alerts';
import { alertText, hasMessage, messageFor, storedMessage, waitText } from '../messages';
import { findRoute, route } from '../router';

describe('AttemptLimiter', () => {
	test('blocks after the limit and frees up when the window ends', () => {
		let now = 0;
		const limiter = new AttemptLimiter(3, 60_000, () => now);
		expect([1, 2, 3].map(() => limiter.take('a'))).toEqual([0, 0, 0]);
		expect(limiter.take('a')).toBe(60);
		expect(limiter.take('b')).toBe(0);
		now = 59_500;
		expect(limiter.take('a')).toBe(1);
		now = 60_000;
		expect(limiter.take('a')).toBe(0);
	});

	test('released attempts do not count', () => {
		const limiter = new AttemptLimiter(1, 60_000, () => 0);
		for (let i = 0; i < 5; i++) {
			expect(limiter.take('a')).toBe(0);
			limiter.release('a');
		}
	});
});

describe('router', () => {
	const id = '6f1c2f0e-6f59-4d3a-9d0f-0c1f6f7a1b2c';
	const handler = () => null;
	const routes = [
		route('GET', '/api/things', 'view', handler),
		route('SAVE', '/api/things/:id', 'view', handler),
		route('POST', '/api/people/:~who/lock', 'view', handler)
	];

	test('matches uuids for :id and any segment for :~name', () => {
		expect(findRoute(routes, 'PATCH', `/api/things/${id}`)?.params).toEqual({ id });
		expect(findRoute(routes, 'POST', `/api/things/${id}`)?.params).toEqual({ id });
		expect(findRoute(routes, 'PATCH', '/api/things/1')).toBeNull();
		expect(findRoute(routes, 'POST', '/api/people/abc123/lock')?.params).toEqual({ who: 'abc123' });
	});

	test('rejects other methods and malformed escapes', () => {
		expect(findRoute(routes, 'DELETE', '/api/things')).toBeNull();
		expect(findRoute(routes, 'GET', '/api/%E0%A4%A')).toBeNull();
	});
});

describe('messages', () => {
	// Generic codes whose text depends on the status only.
	const byStatus = new Set(['forbidden', 'not_found', 'unauthorized']);

	test('every code used by the API has Turkish text', () => {
		const dir = join(import.meta.dirname, '..');
		const missing: string[] = [];
		for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
			const source = readFileSync(join(dir, file), 'utf8');
			const calls = source.matchAll(
				/(?:fail|HttpError)\(\s*\d{3},\s*'([\w.]+)'(?:,\s*'([\w.]+)')?/g
			);
			for (const [, code, detail] of calls)
				if (!byStatus.has(code) && !hasMessage(detail ? `${code}.${detail}` : code))
					missing.push(`${file}: ${code} ${detail ?? ''}`);
		}
		expect(missing).toEqual([]);
	});

	test('every alert the rule engine can raise is shown in Turkish', () => {
		const facts: DeviceFacts = {
			deviceId: 'd',
			status: 'online',
			lastSeenAt: null,
			diskPct: 95.4,
			upgradableCount: 12,
			avg: { cpuPct: 96, memPct: 97, tempC: 88 },
			forbiddenInstalled: ['steam', 'wine']
		};
		const shown = alertKindList.map((kind) => {
			const { message } = evaluateRule(
				{ kind, threshold: 1, durationMin: 15 },
				kind === 'offline' ? { ...facts, status: 'offline', lastSeenAt: new Date(0) } : facts,
				new Date(90 * 60_000)
			);
			expect(alertText(message)).not.toBe(message);
			return alertText(message);
		});
		expect(shown).toContain('90 dakikadır çevrimdışı');
		expect(shown).toContain('İşlemci 15 dakikadır %96');
		expect(shown).toContain('Yasak paketler: steam, wine');
		expect(alertText('başka')).toBe('başka');
	});

	test('fills in details and keeps unknown stored errors readable', () => {
		expect(messageFor(429, 'too_many_attempts', waitText(90))).toContain('2 dakika');
		expect(messageFor(400, 'something_else')).not.toContain('something_else');
		expect(storedMessage(null)).toBeNull();
		expect(storedMessage('connection reset')).toBe('connection reset');
	});
});

describe('alert kinds', () => {
	// The apps carry their own labels; a kind without one would show its raw code.
	const root = join(import.meta.dirname, '../..');
	const sources = {
		android: readFileSync(
			join(root, 'android/app/src/main/java/tr/edu/tebesir/mobile/ui/AlertKinds.kt'),
			'utf8'
		),
		ios: readFileSync(join(root, 'ios/Tebesir/AlertKinds.swift'), 'utf8')
	};
	for (const [app, source] of Object.entries(sources))
		test(`${app} knows every rule kind`, () => {
			expect(alertKindList.filter((k) => !source.includes(`"${k}"`))).toEqual([]);
		});
});
