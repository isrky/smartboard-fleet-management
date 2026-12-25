import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apnsClient, apnsConfig, apnsConfigOrOff, apnsJwt } from './apns';
import {
	apnsPayload,
	pushGrouper,
	wants,
	type PushEvent,
	type PushNote,
	type PushTarget
} from './push';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const vars = { APNS_KEY: pem, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456' };

let n = 0;
const event = (device: string, over: Partial<PushEvent> = {}): PushEvent => ({
	state: 'opened',
	alertId: `alert-${++n}`,
	ruleId: '11111111-1111-4111-8111-111111111111',
	ruleName: 'Tahta çevrimdışı',
	severity: 'warning',
	message: 'Offline for 30 min',
	deviceId: device,
	deviceName: device,
	schoolId: '22222222-2222-4222-8222-222222222222',
	schoolName: 'Demo Lisesi',
	...over
});

describe('push notes', () => {
	it('names the board and speaks Turkish', () => {
		const [note] = pushGrouper()([event('9-A')]);
		expect(note).toMatchObject({
			title: '9-A · Tahta çevrimdışı',
			subtitle: 'Demo Lisesi',
			body: '30 dakikadır çevrimdışı',
			deviceId: '9-A',
			sound: true
		});
		expect(note.alertIds).toHaveLength(1);
	});

	it('joins boards of one rule and school, also when they follow later', () => {
		let now = 0;
		const group = pushGrouper(() => now);
		const [first] = group([event('9-A'), event('9-B')]);
		expect(first).toMatchObject({ title: '2 tahta · Tahta çevrimdışı', body: '9-A, 9-B' });
		now += 60_000;
		const [second] = group([event('9-C'), event('9-D'), event('9-E')]);
		expect(second).toMatchObject({ body: '9-A, 9-B, 9-C ve 2 tahta daha', sound: false });
		expect(second.collapseId).toBe(first.collapseId);
		expect(second.deviceId).toBeUndefined();
		now += 11 * 60_000;
		expect(group([event('9-F')])[0]).toMatchObject({
			body: '30 dakikadır çevrimdışı',
			sound: true
		});
	});

	it('keeps schools and rules apart', () => {
		const notes = pushGrouper()([
			event('9-A'),
			event('9-B', { schoolId: '33333333-3333-4333-8333-333333333333' }),
			event('9-A', { ruleId: '44444444-4444-4444-8444-444444444444' })
		]);
		expect(new Set(notes.map((x) => x.collapseId)).size).toBe(3);
	});

	it('drops recovered boards and stays quiet about one that flaps', () => {
		const group = pushGrouper();
		group([event('9-A'), event('9-B')]);
		const [over] = group([event('9-A', { state: 'resolved' })]);
		expect(over).toMatchObject({ title: 'Düzeldi · 9-A', sound: false, alertIds: [] });
		group([event('9-B', { state: 'resolved' })]);
		expect(group([event('9-A')])[0]).toMatchObject({ deviceId: '9-A', sound: false });
		group([event('9-A', { state: 'resolved' })]);
		expect(group([event('9-Z')])[0].sound).toBe(true);
	});

	it('fits Apple’s limits for a whole school', () => {
		const [note] = pushGrouper()(
			Array.from({ length: 300 }, (_, i) =>
				event(crypto.randomUUID(), { alertId: crypto.randomUUID(), deviceName: `Tahta ${i}` })
			)
		);
		expect(Buffer.byteLength(JSON.stringify(apnsPayload(note)))).toBeLessThan(4096);
		expect(Buffer.byteLength(note.collapseId!)).toBeLessThanOrEqual(64);
	});

	it('goes only to people who may see the school and asked for it', () => {
		const [note] = pushGrouper()([event('9-A')]);
		const target: PushTarget = {
			id: 'x',
			token: 'x',
			platform: 'ios',
			sandbox: false,
			minSeverity: 'warning',
			resolved: false,
			role: 'school_admin',
			schoolIds: [note.schoolId!]
		};
		expect(wants(target, note)).toBe(true);
		expect(wants({ ...target, schoolIds: [] }, note)).toBe(false);
		expect(wants({ ...target, schoolIds: [], role: 'superadmin' }, note)).toBe(true);
		expect(wants({ ...target, minSeverity: 'critical' }, note)).toBe(false);
		expect(wants(target, { ...note, resolved: true })).toBe(false);
	});
});

describe('apns', () => {
	let server: Http2Server;
	let host: string;
	const seen: { headers: Record<string, unknown>; body: string }[] = [];

	beforeAll(async () => {
		server = createServer();
		server.on('stream', (stream, headers) => {
			let body = '';
			stream.on('data', (c) => (body += c));
			stream.on('end', () => {
				seen.push({ headers, body });
				const bad = String(headers[':path']).endsWith('bad');
				stream.respond({ ':status': bad ? 400 : 200 });
				stream.end(bad ? '{"reason":"BadDeviceToken"}' : '');
			});
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	afterAll(() => server.close());

	it('reads the key as a file, on one line and as base64', () => {
		expect(apnsConfig({})).toBeNull();
		for (const APNS_KEY of [pem, pem.replaceAll('\n', '\\n'), Buffer.from(pem).toString('base64')])
			expect(apnsConfig({ ...vars, APNS_KEY })?.keyId).toBe('KEY1234567');
		let problem = '';
		expect(apnsConfigOrOff({ ...vars, APNS_TEAM_ID: '' }, (p) => (problem = p))).toBeNull();
		expect(problem).toContain('APNS_TEAM_ID');
	});

	it('signs a token Apple can check', () => {
		const [head, body, signature] = apnsJwt(apnsConfig(vars)!).split('.');
		expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({
			alg: 'ES256',
			kid: 'KEY1234567'
		});
		expect(
			verify(
				'sha256',
				Buffer.from(`${head}.${body}`),
				{ key: publicKey, dsaEncoding: 'ieee-p1363' },
				Buffer.from(signature, 'base64url')
			)
		).toBe(true);
	});

	it('sends over http/2 and reports why Apple refused', async () => {
		const client = apnsClient(apnsConfig(vars)!, { production: host, sandbox: host });
		const note: PushNote = pushGrouper()([event('9-A')])[0];
		const message = {
			topic: 'tr.edu.tebesir.mobile',
			sandbox: false,
			payload: apnsPayload(note),
			collapseId: note.collapseId
		};
		expect(await client.send({ ...message, token: 'good' })).toEqual({ ok: true });
		expect(await client.send({ ...message, token: 'bad' })).toEqual({
			ok: false,
			status: 400,
			reason: 'BadDeviceToken'
		});
		expect(seen[0].headers).toMatchObject({
			':path': '/3/device/good',
			'apns-topic': 'tr.edu.tebesir.mobile',
			'apns-push-type': 'alert'
		});
		expect(JSON.parse(seen[0].body).aps.alert.title).toBe('9-A · Tahta çevrimdışı');
		client.close();
		const down = apnsClient(apnsConfig(vars)!, {
			production: 'http://127.0.0.1:1',
			sandbox: 'http://127.0.0.1:1'
		});
		expect((await down.send({ ...message, token: 'good' })).ok).toBe(false);
	});
});
