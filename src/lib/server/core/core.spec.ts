import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { authMessage } from '../../protocol';
import { pickSchedule } from './agent-config';
import { evaluateRule, type DeviceFacts } from './alerts';
import { deriveSecret, enrollCode, normalizeEnrollToken, Signer, verifyEd25519 } from './crypto';
import { hardwareMacs, sameBoard } from './device-identity';
import { etaClassroom, roomKey, sameSchoolCode } from './eta';
import { resolveSecrets } from './secrets';
import { signTicket, verifyTicket } from './tickets';

const facts = (over: Partial<DeviceFacts> = {}): DeviceFacts => ({
	deviceId: 'd1',
	status: 'online',
	lastSeenAt: new Date('2026-09-01T08:00:00Z'),
	diskPct: 50,
	upgradableCount: 0,
	avg: { cpuPct: 20, memPct: 40, tempC: 50 },
	forbiddenInstalled: [],
	...over
});
const now = new Date('2026-09-01T09:00:00Z');

describe('evaluateRule', () => {
	it('offline fires only after the threshold in minutes', () => {
		const rule = { kind: 'offline' as const, threshold: 30, durationMin: 5 };
		expect(evaluateRule(rule, facts({ status: 'offline' }), now).firing).toBe(true); // 60 min
		const recent = facts({ status: 'offline', lastSeenAt: new Date('2026-09-01T08:45:00Z') });
		expect(evaluateRule(rule, recent, now).firing).toBe(false);
		expect(evaluateRule(rule, facts(), now).firing).toBe(false);
	});

	it('never-seen offline device fires', () => {
		const rule = { kind: 'offline' as const, threshold: 30, durationMin: 5 };
		expect(evaluateRule(rule, facts({ status: 'offline', lastSeenAt: null }), now).firing).toBe(
			true
		);
	});

	it('averages drive cpu/mem/temp and require an online device', () => {
		const cpu = { kind: 'cpu_high' as const, threshold: 90, durationMin: 10 };
		expect(
			evaluateRule(cpu, facts({ avg: { cpuPct: 95, memPct: 0, tempC: null } }), now).firing
		).toBe(true);
		expect(
			evaluateRule(
				cpu,
				facts({ status: 'offline', avg: { cpuPct: 95, memPct: 0, tempC: null } }),
				now
			).firing
		).toBe(false);
		expect(evaluateRule(cpu, facts({ avg: null }), now).firing).toBe(false);
		const temp = { kind: 'temp_high' as const, threshold: 80, durationMin: 10 };
		expect(
			evaluateRule(temp, facts({ avg: { cpuPct: 0, memPct: 0, tempC: null } }), now).firing
		).toBe(false);
	});

	it('disk, updates and forbidden packages', () => {
		expect(
			evaluateRule(
				{ kind: 'disk_high', threshold: 90, durationMin: 0 },
				facts({ diskPct: 93 }),
				now
			).firing
		).toBe(true);
		expect(
			evaluateRule(
				{ kind: 'updates_pending', threshold: 5, durationMin: 0 },
				facts({ upgradableCount: 5 }),
				now
			).firing
		).toBe(false);
		expect(
			evaluateRule(
				{ kind: 'updates_pending', threshold: 5, durationMin: 0 },
				facts({ upgradableCount: 6 }),
				now
			).firing
		).toBe(true);
		const v = evaluateRule(
			{ kind: 'forbidden_package', threshold: 0, durationMin: 0 },
			facts({ forbiddenInstalled: ['steam'] }),
			now
		);
		expect(v).toEqual({ firing: true, message: 'Forbidden packages: steam' });
	});
});

describe('pickSchedule', () => {
	const s = (name: string) => ({
		enabled: true,
		timezone: 'Europe/Istanbul',
		days: [],
		holidays: [name]
	});
	const rows = [
		{ schoolId: null, groupId: null, schedule: s('global'), createdAt: new Date(1) },
		{ schoolId: 'school', groupId: null, schedule: s('school-old'), createdAt: new Date(2) },
		{ schoolId: 'school', groupId: null, schedule: s('school-new'), createdAt: new Date(3) },
		{ schoolId: 'school', groupId: 'g1', schedule: s('group'), createdAt: new Date(1) }
	];
	it('prefers group, then newest school, then global', () => {
		expect(pickSchedule(rows, { schoolId: 'school', groupIds: ['g1'] })?.holidays).toEqual([
			'group'
		]);
		expect(pickSchedule(rows, { schoolId: 'school', groupIds: [] })?.holidays).toEqual([
			'school-new'
		]);
		expect(pickSchedule(rows, { schoolId: 'other', groupIds: ['g2'] })?.holidays).toEqual([
			'global'
		]);
		expect(pickSchedule([], { schoolId: 'x', groupIds: [] })).toBeNull();
	});
});

describe('crypto', () => {
	it('verifies agent handshake signatures', () => {
		const { publicKey, privateKey } = generateKeyPairSync('ed25519');
		const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
		const msg = authMessage('nonce', 'device');
		const sig = sign(null, Buffer.from(msg), privateKey).toString('base64');
		expect(verifyEd25519(raw, msg, sig)).toBe(true);
		expect(verifyEd25519(raw, authMessage('other', 'device'), sig)).toBe(false);
		expect(verifyEd25519('not-a-key', msg, sig)).toBe(false);
	});

	it('Signer output verifies with its own public key', () => {
		const signer = new Signer(deriveSecret('master', 'seed'));
		const digest = 'a'.repeat(64);
		expect(verifyEd25519(signer.publicKeyBase64, digest, signer.signDigest(digest))).toBe(true);
	});

	it('secrets are deterministic per master secret', () => {
		const a = resolveSecrets({ BETTER_AUTH_SECRET: 'x'.repeat(32) });
		const b = resolveSecrets({ BETTER_AUTH_SECRET: 'x'.repeat(32) });
		expect(a.signer.publicKeyBase64).toBe(b.signer.publicKeyBase64);
		expect(() => resolveSecrets({})).toThrow();
	});
});

describe('enrollment codes', () => {
	it('are 12 Crockford base32 chars in groups of four', () => {
		for (let i = 0; i < 50; i++)
			expect(enrollCode()).toMatch(
				/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/
			);
	});
	it('normalize case, dashes, spaces and look-alike letters', () => {
		const canonical = normalizeEnrollToken('AB1D-EF0H-JKMN');
		expect(canonical).toBe('AB1DEF0HJKMN');
		for (const typed of ['ab1d-ef0h-jkmn', 'ABID EFOH JKMN', ' abld-efoh-jkmn ', 'AB1DEF0HJKMN'])
			expect(normalizeEnrollToken(typed)).toBe(canonical);
	});
	it('leave legacy base64url tokens untouched', () => {
		const legacy = 'q3Vx-_9ZkP0aLmN2bC4dE6fG8hJ1kL3m';
		expect(normalizeEnrollToken(legacy)).toBe(legacy);
		expect(normalizeEnrollToken('TOK')).toBe('TOK');
	});
});

describe('tunnel tickets', () => {
	const secret = Buffer.from('secret');
	const t = { sessionId: 's', deviceId: 'd', userId: 'u', viewOnly: true, exp: 2_000 };
	it('round-trips and rejects tampering/expiry', () => {
		const ticket = signTicket(t, secret);
		expect(verifyTicket(ticket, secret, 1_000)).toEqual(t);
		expect(verifyTicket(ticket, secret, 3_000)).toBeNull();
		expect(verifyTicket(ticket, Buffer.from('other'), 1_000)).toBeNull();
		const [body, mac] = ticket.split('.');
		const forged = Buffer.from(JSON.stringify({ ...t, viewOnly: false })).toString('base64url');
		expect(verifyTicket(`${forged}.${mac}`, secret, 1_000)).toBeNull();
		expect(body).toBeTruthy();
	});
});

describe('device identity', () => {
	const a = '00:1a:2b:3c:4d:01';
	const b = '00:1a:2b:3c:4d:02';
	it('keeps only hardware MACs', () => {
		expect(
			hardwareMacs(['00:1A:2B:3C:4D:01', a, '02:42:ac:11:00:02', '00:00:00:00:00:00', 'x'])
		).toEqual([a]);
	});
	it('does not merge distinct boards that share an OEM serial', () => {
		expect(sameBoard({ serial: 'OEM123', macs: [a] }, { serial: 'OEM123', macs: [b] })).toBe(false);
	});
	it('recognises a re-imaged board', () => {
		expect(sameBoard({ serial: 'SN1', macs: [a, b] }, { serial: 'SN1', macs: [b] })).toBe(true);
		expect(sameBoard({ serial: `unknown-${a}`, macs: [a] }, { serial: '', macs: [a] })).toBe(true);
	});
	it('refuses conflicting serials, missing MACs and virtual-only MACs', () => {
		expect(sameBoard({ serial: 'SN1', macs: [a] }, { serial: 'SN2', macs: [a] })).toBe(false);
		expect(sameBoard({ serial: 'SN1', macs: [] }, { serial: 'SN1', macs: [] })).toBe(false);
		const v = '02:42:ac:11:00:02';
		expect(sameBoard({ serial: 'SN1', macs: [v] }, { serial: 'SN1', macs: [v] })).toBe(false);
	});
});

describe('ETA Kayıt matching', () => {
	const reg = {
		registered: true,
		schoolCode: '123456',
		schoolName: 'Atatürk Anadolu Lisesi',
		cityName: 'Ankara',
		townName: 'Çankaya',
		unitName: ' 9-A ',
		boardId: '4821',
		mac: 'AA:BB:CC:DD:EE:01',
		checkedAt: 0
	};

	it('matches typed classroom names loosely', () => {
		expect(roomKey('9 - a')).toBe(roomKey('9-A'));
		expect(roomKey(' 10  B ')).toBe(roomKey('10 b'));
		expect(roomKey('İnkılap Sınıfı')).toBe(roomKey('inkılap sınıfı'));
		expect(roomKey('9-A')).not.toBe(roomKey('9-B'));
	});

	it('compares kurum kodları ignoring leading zeros', () => {
		expect(sameSchoolCode('012345', '12345')).toBe(true);
		expect(sameSchoolCode('123456', '654321')).toBe(false);
		expect(sameSchoolCode('', '')).toBe(false);
		expect(sameSchoolCode('123456', null)).toBe(false);
	});

	it('only yields a classroom for a registered board of the same school', () => {
		expect(etaClassroom(reg, '123456')).toBe('9-A');
		expect(etaClassroom(reg, '999999')).toBeNull();
		expect(etaClassroom({ ...reg, registered: false }, '123456')).toBeNull();
		expect(etaClassroom({ ...reg, unitName: '  ' }, '123456')).toBeNull();
		expect(etaClassroom(null, '123456')).toBeNull();
	});
});
