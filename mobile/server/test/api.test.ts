// The mobile API against a real, migrated Postgres. Creates its own schools and users and removes
// them again. Run with DATABASE_URL set:
//   bun test mobile/server
import './setup';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { board, pixelAt } from './fake-board';
import type { ControlMessage, FleetEvent } from '../../../src/lib/server/core/bus';

const suite = process.env.DATABASE_URL ? describe : describe.skip;
if (!process.env.DATABASE_URL && process.env.CI)
	throw new Error('DATABASE_URL is required for the mobile API tests in CI');

const uploads = mkdtempSync(join(tmpdir(), 'tebesir-mobile-'));
process.env.UPLOAD_DIR = uploads;

// Response bodies are checked field by field, so their types add nothing here.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;
type Reply = { status: number; body: any };
/* eslint-enable @typescript-eslint/no-explicit-any */

const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, on: '08:00', off: '17:00' }));

suite('mobile API', () => {
	let ctx: typeof import('../context');
	let handle: typeof import('../app').handle;
	let users: typeof import('../commands').users;

	const tag = `m${Date.now().toString(36)}`;
	const PASSWORD = ' correct horse battery ';
	const schoolIds: string[] = [];
	const userIds: string[] = [];
	const deviceIds: string[] = [];
	const controls: ControlMessage[] = [];
	const events: FleetEvent[] = [];
	const tokens: Record<string, string> = {};
	let a: string,
		b: string,
		roomA: string,
		roomB: string,
		boardA: string,
		boardA2: string,
		boardB: string;

	async function call(
		who: string | null,
		method: string,
		path: string,
		body?: unknown,
		headers: Record<string, string> = {}
	): Promise<Reply> {
		const res = await handle(
			new Request(`http://mobile.test${path}`, {
				method,
				headers: {
					...(who ? { authorization: `Bearer ${tokens[who] ?? who}` } : {}),
					...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
					'x-test-ip': '10.1.1.1',
					...headers
				},
				body:
					body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body)
			})
		);
		return { status: res.status, body: await res.json().catch(() => null) };
	}

	const email = (name: string) => `${tag}-${name}@example.test`;
	const signIn = (name: string, password = PASSWORD, ip = '10.1.1.1') =>
		call(null, 'POST', '/api/v1/login', { email: email(name), password }, { 'x-test-ip': ip });

	async function auditOf(action: string, targetId?: string) {
		const rows = await ctx.db
			.select()
			.from(ctx.schema.auditLog)
			.where(eq(ctx.schema.auditLog.action, action));
		return rows.filter(
			(r) => (targetId ? r.targetId === targetId : true) && !!r.userEmail?.startsWith(tag)
		);
	}

	const settled = () => Bun.sleep(150);

	beforeAll(async () => {
		ctx = await import('../context');
		({ handle } = await import('../app'));
		({ users } = await import('../commands'));
		const { db, schema } = ctx;
		const { CONTROL_CHANNEL, EVENTS_CHANNEL } = await import('../../../src/lib/server/core/bus');
		await ctx.sql.listen(CONTROL_CHANNEL, (m) => void controls.push(JSON.parse(m)));
		await ctx.sql.listen(EVENTS_CHANNEL, (m) => void events.push(JSON.parse(m)));

		const schools = await db
			.insert(schema.school)
			.values([{ name: `${tag} A` }, { name: `${tag} B` }])
			.returning({ id: schema.school.id });
		schoolIds.push(...schools.map((s) => s.id));
		[a, b] = schoolIds;
		const rooms = await db
			.insert(schema.room)
			.values([
				{ schoolId: a, name: '9-A' },
				{ schoolId: b, name: '9-B' }
			])
			.returning({ id: schema.room.id });
		[roomA, roomB] = rooms.map((r) => r.id);
		const telemetry = {
			cpuPct: 12,
			load1: 0.5,
			memUsedMb: 2000,
			memTotalMb: 4000,
			diskUsedGb: 95,
			diskTotalGb: 100,
			tempC: 50,
			uptimeSec: 100,
			activeUser: null,
			screenOn: true,
			volumePct: 40,
			net: []
		};
		const board = (name: string, schoolId: string, roomId: string) => ({
			name: `${tag} ${name}`,
			hostname: `${tag}-${name}`,
			serial: `${tag}-${name}`,
			schoolId,
			roomId,
			status: 'online' as const,
			capabilities: ['vnc', 'pty'],
			telemetry
		});
		const boards = await db
			.insert(schema.device)
			.values([board('a1', a, roomA), board('a2', a, roomA), board('b1', b, roomB)])
			.returning({ id: schema.device.id });
		deviceIds.push(...boards.map((d) => d.id));
		[boardA, boardA2, boardB] = deviceIds;

		for (const [name, role, schoolIds] of [
			['root', 'superadmin', []],
			['admin', 'school_admin', [a]],
			['viewer', 'viewer', [a]]
		] as const) {
			const id = await users.createUser({
				name: `${tag} ${name}`,
				email: email(name),
				role,
				schoolIds: [...schoolIds],
				password: PASSWORD
			});
			userIds.push(id);
			const res = await signIn(name);
			expect(res.status).toBe(200);
			tokens[name] = res.body.token;
		}
	});

	afterAll(async () => {
		const { db, schema, sql } = ctx;
		const mine = await db
			.selectDistinct({ jobId: schema.command.jobId })
			.from(schema.command)
			.where(inArray(schema.command.deviceId, deviceIds));
		const jobs = mine.map((m) => m.jobId).filter((id): id is string => id !== null);
		await db.delete(schema.auditLog).where(inArray(schema.auditLog.userId, userIds));
		await db.delete(schema.device).where(inArray(schema.device.id, deviceIds));
		if (jobs.length) await db.delete(schema.job).where(inArray(schema.job.id, jobs));
		await db.delete(schema.school).where(inArray(schema.school.id, schoolIds));
		await db.delete(schema.user).where(inArray(schema.user.id, userIds));
		await sql.end({ timeout: 5 });
		rmSync(uploads, { recursive: true, force: true });
	});

	describe('sessions', () => {
		test('need a valid token and answer in Turkish', async () => {
			const none = await call(null, 'GET', '/api/v1/me');
			expect(none.status).toBe(401);
			expect(none.body).toEqual({
				error: 'Oturumunuz sona erdi. Yeniden giriş yapın.',
				code: 'unauthorized'
			});
			expect((await call('nonsense', 'GET', '/api/v1/me')).status).toBe(401);
		});

		test('do not expose the better-auth routes', async () => {
			const res = await call(null, 'POST', '/api/auth/sign-in/email', {
				email: email('root'),
				password: PASSWORD
			});
			expect(res.status).toBe(401);
		});

		test('sign-in is audited with the school of the user', async () => {
			const rows = await auditOf('auth.login');
			const admin = rows.find((r) => r.userEmail === email('admin'));
			expect(admin?.schoolId).toBe(a);
			expect(admin?.ip).toBe('10.1.1.1');
		});

		test('wrong passwords are limited per account, without locking the school out', async () => {
			for (let i = 0; i < 8; i++)
				expect((await signIn('viewer', 'wrong-password', '10.2.2.2')).status).toBe(401);
			const blocked = await signIn('viewer', PASSWORD, '10.2.2.2');
			expect(blocked.status).toBe(429);
			expect(blocked.body.error).toContain('dakika');
			expect((await signIn('admin', PASSWORD, '10.2.2.2')).status).toBe(200);
			expect((await signIn('viewer', PASSWORD, '10.3.3.3')).status).toBe(200);
		});

		test('sign-out ends the session on the server', async () => {
			const { token } = (await signIn('viewer')).body;
			expect((await call(token, 'POST', '/api/v1/logout')).status).toBe(200);
			expect((await call(token, 'GET', '/api/v1/me')).status).toBe(401);
			expect((await call('viewer', 'GET', '/api/v1/me')).status).toBe(200);
		});

		test('changing the password keeps this device signed in and ends the others', async () => {
			const here = (await signIn('viewer')).body.token;
			const next = '  yeni parola 123 ';
			const change = (currentPassword: string, newPassword: string, confirmPassword: string) =>
				call(here, 'POST', '/api/v1/settings/password', {
					currentPassword,
					newPassword,
					confirmPassword
				});
			expect((await change('wrong', next, next)).body.code).toBe('user.wrong_password');
			expect((await change(PASSWORD, next, next.trim())).body.code).toBe('user.password_mismatch');
			const ok = await change(PASSWORD, next, next);
			expect(ok.status).toBe(200);
			expect((await call(ok.body.token, 'GET', '/api/v1/me')).status).toBe(200);
			expect((await call('viewer', 'GET', '/api/v1/me')).status).toBe(401);
			expect((await signIn('viewer', next.trim(), '10.4.4.4')).status).toBe(401);
			tokens.viewer = (await signIn('viewer', next)).body.token;
		});
	});

	describe('permissions', () => {
		test('a viewer reads but cannot act', async () => {
			expect((await call('viewer', 'GET', `/api/v1/devices/${boardA}`)).status).toBe(200);
			const denied: [string, string, Json?][] = [
				['GET', '/api/v1/scripts'],
				['GET', '/api/v1/audit'],
				['GET', '/api/v1/users'],
				['GET', '/api/v1/commands/options'],
				['GET', '/api/v1/alerts/meta'],
				['GET', '/api/v1/enrollment'],
				['POST', '/api/v1/schools', { name: 'Yeni okul' }],
				['POST', `/api/v1/devices/${boardA}/remote`, {}],
				['POST', `/api/v1/devices/${boardA}/action`, { action: 'rename', name: 'x' }],
				['POST', '/api/v1/commands', { kind: 'reboot', target: { deviceIds: [boardA] } }]
			];
			for (const [method, path, body] of denied)
				expect([path, (await call('viewer', method, path, body)).status]).toEqual([path, 403]);
		});

		test('a school admin sees only their own school', async () => {
			expect((await call('admin', 'GET', `/api/v1/devices/${boardB}`)).status).toBe(404);
			expect((await call('admin', 'GET', `/api/v1/schools/${b}`)).status).toBe(404);
			const list = await call('admin', 'GET', `/api/v1/devices?q=${tag}`);
			expect(list.body.items.map((d: Json) => d.id).sort()).toEqual([boardA, boardA2].sort());
			const sent = await call('admin', 'POST', '/api/v1/commands', {
				kind: 'reboot',
				args: { delaySec: 0 },
				target: { deviceIds: [boardB] }
			});
			expect(sent.status).toBe(400);
		});

		test('a school admin cannot manage organisation-wide records', async () => {
			const rule = {
				name: `${tag} genel`,
				kind: 'offline',
				severity: 'warning',
				threshold: 10,
				durationMin: 10,
				channelIds: [],
				enabled: true
			};
			expect((await call('admin', 'POST', '/api/v1/alerts/rules', rule)).status).toBe(403);
			const schedule = {
				name: `${tag} genel`,
				enabled: true,
				scope: { kind: 'global' },
				schedule: {
					enabled: true,
					timezone: 'Europe/Istanbul',
					days: week,
					holidays: []
				}
			};
			expect((await call('admin', 'POST', '/api/v1/schedules', schedule)).status).toBe(403);
			const automation = {
				name: `${tag} genel`,
				kind: 'reboot',
				args: { delaySec: 0 },
				target: { kind: 'all' },
				schedule: { frequency: 'daily', time: '03:00' },
				enabled: true
			};
			expect((await call('admin', 'POST', '/api/v1/automations', automation)).status).toBe(403);
		});

		test('malformed ids are not found, not a server error', async () => {
			for (const path of ['/api/v1/devices/abc', '/api/v1/jobs/1', '/api/v1/schools/x'])
				expect((await call('root', 'GET', path)).status).toBe(404);
		});
	});

	describe('audit log', () => {
		test('school admins see only entries of their schools', async () => {
			await call('root', 'POST', `/api/v1/devices/${boardB}/action`, {
				action: 'notes',
				notes: 'gizli'
			});
			const own = await call('admin', 'POST', `/api/v1/devices/${boardA}/action`, {
				action: 'rename',
				name: `${tag} a1`
			});
			expect(own.status).toBe(200);
			const { body } = await call('admin', 'GET', '/api/v1/audit');
			expect(body.total).toBeGreaterThan(0);
			expect(new Set(body.items.map((i: Json) => i.schoolId))).toEqual(new Set([a]));
			expect(body.items.some((i: Json) => i.action === 'device.rename')).toBe(true);
			expect((await auditOf('device.notes', boardB))[0].schoolId).toBe(b);
		});
	});

	describe('boards', () => {
		test('telemetry carries memory and disk percentages', async () => {
			const { body } = await call('admin', 'GET', `/api/v1/devices/${boardA}?range=6h`);
			expect(body.device.telemetry).toMatchObject({ memPct: 50, diskPct: 95 });
			expect(body.can).toEqual({
				command: true,
				remote: true,
				terminal: body.can.terminal,
				manage: true,
				ackAlerts: true
			});
			const list = await call('admin', 'GET', `/api/v1/devices?q=${tag}`);
			expect(list.body.items[0].telemetry.diskPct).toBe(95);
			expect(list.body.counts.diskHigh).toBe(2);
			const overview = await call('admin', 'GET', '/api/v1/overview');
			expect(overview.body.attention.map((d: Json) => d.id).sort()).toEqual(
				[boardA, boardA2].sort()
			);
		});

		test('search treats % and _ as plain characters', async () => {
			expect((await call('admin', 'GET', '/api/v1/devices?q=%25')).body.total).toBe(0);
		});

		test('remote tickets point at the gateway', async () => {
			const { status, body } = await call('admin', 'POST', `/api/v1/devices/${boardA}/remote`, {
				viewOnly: true
			});
			expect(status).toBe(200);
			expect(body.viewOnly).toBe(true);
			expect(body.url).toMatch(/^wss?:\/\/.+\/tunnel\?kind=vnc&ticket=/);
		});

		test('long notes are refused instead of cut', async () => {
			const res = await call('admin', 'POST', `/api/v1/devices/${boardA}/action`, {
				action: 'notes',
				notes: 'x'.repeat(4001)
			});
			expect(res.body.code).toBe('notes_too_long');
		});

		test('groups of another school are refused', async () => {
			const { db, schema } = ctx;
			const [g] = await db
				.insert(schema.deviceGroup)
				.values({ schoolId: b, name: `${tag} b`, color: 'success' })
				.returning({ id: schema.deviceGroup.id });
			const res = await call('admin', 'POST', `/api/v1/devices/${boardA}/action`, {
				action: 'groups',
				groupIds: [g.id]
			});
			expect(res.body.code).toBe('invalid_group');
		});
	});

	test('a finished screenshot can be found and opened', async () => {
		const sent = await call('admin', 'POST', '/api/v1/commands', {
			kind: 'screenshot',
			target: { deviceIds: [boardA] }
		});
		const [id] = sent.body.commandIds;
		const { command } = ctx.schema;
		await ctx.db
			.update(command)
			.set({
				status: 'succeeded',
				finishedAt: new Date(),
				// As the agent reports it.
				result: { exitCode: 0, output: '', error: null, data: { pngBase64: 'aGk=' } }
			})
			.where(eq(command.id, id));
		const board = (await call('viewer', 'GET', `/api/v1/devices/${boardA}`)).body;
		expect(board.latestScreenshot.commandId).toBe(id);
		const shot = (await call('viewer', 'GET', `/api/v1/devices/${boardA}/commands/${id}`)).body;
		expect(shot.result.data.pngBase64).toBe('aGk=');
	});

	describe('commands and files', () => {
		test('an uploaded file can be pushed to boards', async () => {
			const form = new FormData();
			form.set('file', new File(['merhaba'], 'ders notu.txt', { type: 'text/plain' }));
			const up = await call('admin', 'POST', '/api/v1/files', form);
			expect(up.status).toBe(200);
			expect(up.body).toMatchObject({ fileName: 'ders notu.txt', size: 7 });
			const sent = await call('admin', 'POST', '/api/v1/commands', {
				kind: 'push_file',
				args: { fileId: up.body.id, open: true },
				target: { deviceIds: [boardA] }
			});
			expect(sent.status).toBe(200);
			expect(sent.body.count).toBe(1);
			const { db, schema } = ctx;
			const [cmd] = await db
				.select({ args: schema.command.args })
				.from(schema.command)
				.where(eq(schema.command.id, sent.body.commandIds[0]));
			// Boards fetch it from the web console.
			expect(String((cmd.args as Json).url)).toStartWith('https://console.test/api/agent/files/');
			const job = await call('admin', 'GET', `/api/v1/jobs/${sent.body.jobId ?? ''}`);
			if (sent.body.jobId) {
				expect(job.body.job.args).toBeUndefined();
				expect(JSON.stringify(job.body)).not.toContain('signature');
			}
		});

		test('an empty upload is refused', async () => {
			const form = new FormData();
			form.set('file', new File([], 'bos.txt'));
			expect((await call('admin', 'POST', '/api/v1/files', form)).body.code).toBe('file_empty');
			expect((await call('viewer', 'POST', '/api/v1/files', form)).status).toBe(403);
		});

		test('a bulk job is listed, cancelled once and audited for the school', async () => {
			const sent = await call('admin', 'POST', '/api/v1/commands', {
				kind: 'play_video_url',
				args: { url: 'https://example.test/v.mp4', loop: false, volume: 80 },
				target: { deviceIds: [boardA, boardA2] }
			});
			expect(sent.body.count).toBe(2);
			const { jobId } = sent.body;
			const list = await call('admin', 'GET', '/api/v1/jobs');
			expect(list.body.items.find((j: Json) => j.id === jobId)).toMatchObject({
				total: 2,
				pending: 2
			});
			expect((await call('admin', 'POST', `/api/v1/jobs/${jobId}/cancel`)).body.cancelled).toBe(2);
			expect((await call('admin', 'POST', `/api/v1/jobs/${jobId}/cancel`)).body.code).toBe(
				'nothing'
			);
			expect((await auditOf('job.cancel', jobId))[0].schoolId).toBe(a);
		});

		test('only known kinds are accepted', async () => {
			for (const kind of ['set_power_schedule', 'format_disk', '__proto__'])
				expect(
					(
						await call('root', 'POST', '/api/v1/commands', {
							kind,
							target: { deviceIds: [boardA] }
						})
					).body.code
				).toBe('invalid_kind');
		});
	});

	describe('alerts', () => {
		test('rules use the kinds the evaluator knows', async () => {
			const meta = await call('admin', 'GET', '/api/v1/alerts/meta');
			expect(meta.body.kinds).toContain('disk_high');
			expect(Object.keys(meta.body.kindMeta).sort()).toEqual([...meta.body.kinds].sort());
			const rule = {
				name: `${tag} disk`,
				kind: 'disk_high',
				severity: 'warning',
				threshold: 90,
				durationMin: 5,
				schoolId: a,
				channelIds: [],
				enabled: true
			};
			const created = await call('admin', 'POST', '/api/v1/alerts/rules', rule);
			expect(created.status).toBe(200);
			const { id } = created.body;
			const path = `/api/v1/alerts/rules/${id}`;
			expect((await call('admin', 'PATCH', path, { ...rule, threshold: 95 })).status).toBe(200);
			expect((await call('admin', 'PATCH', path, { ...rule, kind: 'disk_usage' })).body.code).toBe(
				'rule.kind'
			);
			const [entry] = await auditOf('alert_rule.update', id);
			expect(entry.details).toMatchObject({ before: { threshold: 90 }, after: { threshold: 95 } });

			const { db, schema } = ctx;
			const [open] = await db
				.insert(schema.alert)
				.values({ ruleId: id, deviceId: boardA, severity: 'critical', message: 'dolu' })
				.returning({ id: schema.alert.id });
			events.length = 0;
			const ack = await call('admin', 'POST', '/api/v1/alerts/ack', { ids: [open.id] });
			expect(ack.body.count).toBe(1);
			await settled();
			expect(events).toContainEqual(
				expect.objectContaining({ alertId: open.id, status: 'acknowledged', severity: 'critical' })
			);
			const listed = await call('admin', 'GET', `/api/v1/alerts?rule=${id}`);
			expect(listed.body.items[0].acknowledgedBy).toBe(`${tag} admin`);
			expect(
				(await call('admin', 'POST', '/api/v1/alerts/delete', { ids: [open.id] })).body.count
			).toBe(1);
			expect((await call('admin', 'DELETE', path)).status).toBe(200);
		});

		test('testing an unreachable channel reports it', async () => {
			const created = await call('admin', 'POST', '/api/v1/alerts/channels', {
				name: `${tag} kanca`,
				kind: 'webhook',
				url: 'http://127.0.0.1:9/x',
				enabled: true
			});
			expect(created.status).toBe(200);
			const path = `/api/v1/alerts/channels/${created.body.id}`;
			const res = await call('admin', 'POST', `${path}/test`);
			expect(res.status).toBe(502);
			expect(res.body.code).toBe('test_failed');
			expect((await call('admin', 'DELETE', path)).status).toBe(200);
		});
	});

	describe('schools', () => {
		test('group changes reach boards that joined and boards that left', async () => {
			const path = `/api/v1/schools/${a}/groups`;
			const base = { name: `${tag} izci`, color: 'info' };
			const created = await call('admin', 'POST', path, { ...base, deviceIds: [boardA] });
			expect(created.status).toBe(200);
			await settled();
			controls.length = 0;
			const saved = await call('admin', 'PATCH', `${path}/${created.body.id}`, {
				...base,
				deviceIds: [boardA2]
			});
			expect(saved.status).toBe(200);
			await settled();
			const config = controls.find((c) => c.type === 'config') as Json | undefined;
			expect([...(config?.deviceIds ?? [])].sort()).toEqual([boardA, boardA2].sort());
			const detail = await call('admin', 'GET', `/api/v1/schools/${a}`);
			expect(detail.body.groups[0].members).toEqual([boardA2]);
			const twin = await call('admin', 'POST', path, {
				...base,
				name: base.name.toLocaleUpperCase('tr')
			});
			expect(twin.body.code).toBe('group.name');
			expect(
				(await call('admin', 'POST', path, { name: 'x', color: 'info', deviceIds: [boardB] })).body
					.code
			).toBe('foreign_board');
		});

		test('rooms can be created through both paths', async () => {
			const old = await call('admin', 'POST', '/api/v1/schools/rooms', {
				schoolId: a,
				name: '10-A',
				floor: 1
			});
			expect(old.status).toBe(200);
			const twin = await call('admin', 'POST', `/api/v1/schools/${a}/rooms`, { name: '10-a' });
			expect(twin.body.error).toBe('Bu adla bir sınıf zaten var.');
			const foreign = await call('admin', 'POST', `/api/v1/schools/${b}/rooms`, { name: '1' });
			expect(foreign.status).toBe(404);
		});

		test('a school with boards cannot be deleted', async () => {
			expect((await call('root', 'DELETE', `/api/v1/schools/${a}`)).body.code).toBe(
				'school.has_devices'
			);
			const made = await call('root', 'POST', '/api/v1/schools', { name: `${tag} bos` });
			expect((await call('admin', 'DELETE', `/api/v1/schools/${made.body.id}`)).status).toBe(403);
			expect((await call('root', 'DELETE', `/api/v1/schools/${made.body.id}`)).status).toBe(200);
		});
	});

	describe('automations and schedules', () => {
		test('an automation is saved, run and removed', async () => {
			const input = {
				name: `${tag} gece`,
				kind: 'shutdown',
				args: { delaySec: 60 },
				target: { kind: 'school', schoolId: a },
				schedule: { frequency: 'weekly', time: '23:00', weekday: 5 },
				enabled: true
			};
			const created = await call('admin', 'POST', '/api/v1/automations', input);
			expect(created.body.error).toBeUndefined();
			const path = `/api/v1/automations/${created.body.id}`;
			const run = await call('admin', 'POST', `${path}/run`);
			expect(run.body.count).toBe(2);
			const row = (await call('admin', 'GET', '/api/v1/automations')).body.find(
				(r: Json) => r.id === created.body.id
			);
			expect(row).toMatchObject({
				targetKind: 'school',
				targetName: `${tag} A`,
				weekday: 5,
				lastError: null,
				manageable: true
			});
			expect(row.lastRunAt).not.toBeNull();
			expect((await call('admin', 'DELETE', path)).status).toBe(200);
			expect((await auditOf('automation.delete', created.body.id))[0].schoolId).toBe(a);
		});

		test('the newer of two schedules for a school wins', async () => {
			const save = (name: string) =>
				call('admin', 'POST', '/api/v1/schedules', {
					name: `${tag} ${name}`,
					enabled: true,
					scope: { kind: 'school', schoolId: a },
					schedule: {
						enabled: true,
						timezone: 'Europe/Istanbul',
						days: week,
						holidays: ['2027-01-01']
					}
				});
			const first = await save('eski');
			expect(first.body.error).toBeUndefined();
			await Bun.sleep(5);
			const second = await save('yeni');
			const rows = (await call('admin', 'GET', '/api/v1/schedules')).body;
			expect(rows.find((r: Json) => r.id === first.body.id).shadowedBy).toBe(`${tag} yeni`);
			const effective = await call('admin', 'GET', `/api/v1/schedules/effective?board=${boardA}`);
			expect(effective.body.winner.id).toBe(second.body.id);
			expect(effective.body.shadowed.map((s: Json) => s.id)).toContain(first.body.id);
		});
	});

	describe('users', () => {
		test('the acting superadmin cannot lock or demote themselves', async () => {
			const path = `/api/v1/users/${userIds[0]}`;
			expect((await call('root', 'POST', `${path}/lock`)).body.code).toBe('user.self_change');
			expect(
				(await call('root', 'PATCH', path, { role: 'viewer', schoolIds: [a] })).body.code
			).toBe('user.self_change');
			expect((await call('root', 'DELETE', path)).body.code).toBe('user.self_change');
		});
	});

	describe('live stream', () => {
		async function open(who: string) {
			const abort = new AbortController();
			const res = await handle(
				new Request('http://mobile.test/api/v1/stream', {
					headers: { authorization: `Bearer ${tokens[who]}` },
					signal: abort.signal
				})
			);
			expect(res.headers.get('content-type')).toBe('text/event-stream');
			const reader = res.body!.getReader();
			let text = '';
			void (async () => {
				const decoder = new TextDecoder();
				for (;;) {
					const { done, value } = await reader
						.read()
						.catch(() => ({ done: true, value: undefined }));
					if (done) return;
					text += decoder.decode(value);
				}
			})();
			return { text: () => text, close: () => abort.abort() };
		}

		test('delivers only events of the caller’s schools', async () => {
			const s = await open('admin');
			const alert = (schoolId: string, alertId: string) =>
				ctx.publishEvent({
					type: 'alert',
					alertId,
					deviceId: boardA,
					schoolId,
					status: 'open',
					severity: 'info'
				});
			await alert(a, 'mine');
			await alert(b, 'theirs');
			await settled();
			expect(s.text()).toContain('mine');
			expect(s.text()).not.toContain('theirs');
			s.close();
		});
	});

	describe('filters', () => {
		test('jobs can be narrowed to mine, a kind and a state', async () => {
			const sent = await call('admin', 'POST', '/api/v1/commands', {
				kind: 'unlock_screen',
				target: { deviceIds: [boardA, boardA2] }
			});
			const { jobId } = sent.body;
			const ids = async (who: string, query: string) => {
				const res = await call(who, 'GET', `/api/v1/jobs?${query}`);
				expect(res.status).toBe(200);
				expect(res.body.total).toBeGreaterThanOrEqual(res.body.items.length);
				return res.body.items.map((j: Json) => j.id);
			};
			expect(await ids('admin', 'mine=1&kind=unlock_screen&status=running')).toEqual([jobId]);
			expect(await ids('admin', 'mine=1&kind=unlock_screen&status=completed')).toEqual([]);
			expect(await ids('viewer', 'mine=1')).toEqual([]);
			expect(await ids('viewer', 'kind=unlock_screen')).toContain(jobId);
			await call('admin', 'POST', `/api/v1/jobs/${jobId}/cancel`);
			expect(await ids('admin', 'mine=1&kind=unlock_screen&status=cancelled')).toEqual([jobId]);
		});

		test('the audit log searches and counts all entries, not one page', async () => {
			const all = (await call('admin', 'GET', '/api/v1/audit')).body;
			const logins = (await call('admin', 'GET', '/api/v1/audit?action=auth.login')).body;
			expect(logins.total).toBeGreaterThan(0);
			expect(logins.total).toBeLessThan(all.total);
			expect(logins.items.every((i: Json) => i.action === 'auth.login')).toBe(true);
			expect(logins.strip.total).toBe(logins.total);
			expect(all.strip.last24h).toBe(all.total);
			expect(all.options.actions).toContain('auth');
			const people = all.options.users.map((u: Json) => u.email);
			expect(people).toContain(email('viewer'));
			expect(people.every((e: string) => e.startsWith(tag))).toBe(true);
			expect((await call('admin', 'GET', '/api/v1/audit?to=2001-01-01')).body.total).toBe(0);
		});

		test('policies report how many boards follow them', async () => {
			const saved = await call('admin', 'POST', '/api/v1/software/policies', {
				name: `${tag} policy`,
				scope: 'school',
				schoolId: a,
				required: 'no-such-package',
				enabled: true
			});
			expect(saved.status).toBe(200);
			const { body } = await call('admin', 'GET', '/api/v1/software/detail?tab=policies');
			const policy = body.policies.find((p: Json) => p.id === saved.body.id);
			expect(policy.summary.boards).toBeGreaterThan(0);
			expect(policy.summary.missingRequired).toBe(policy.summary.boards);
			expect(policy.summary.compliant).toBe(0);
			expect(body.strip.nonCompliant).toBeGreaterThanOrEqual(policy.summary.boards);
			await call('admin', 'DELETE', `/api/v1/software/policies/${saved.body.id}`);
		});

		test('the overview carries the fleet trend', async () => {
			const { body } = await call('root', 'GET', '/api/v1/overview');
			expect(Array.isArray(body.trend)).toBe(true);
			for (const point of body.trend) expect(Number.isNaN(Date.parse(point.ts))).toBe(false);
		});
	});

	test('every list and options route answers', async () => {
		const paths = [
			'/health',
			'/api/v1/me',
			'/api/v1/overview',
			'/api/v1/devices',
			'/api/v1/alerts?tab=history',
			'/api/v1/commands/options',
			'/api/v1/jobs',
			'/api/v1/automations/options',
			'/api/v1/schedules/options',
			'/api/v1/schools',
			'/api/v1/software',
			'/api/v1/software/options',
			'/api/v1/software/detail?tab=updates',
			'/api/v1/software/detail?tab=versions',
			'/api/v1/software/detail?tab=inventory&q=lib',
			'/api/v1/software/detail?tab=policies',
			'/api/v1/scripts',
			'/api/v1/enrollment',
			'/api/v1/settings',
			'/api/v1/users'
		];
		for (const who of ['root', 'admin'])
			for (const path of paths) {
				const expected = who === 'admin' && path === '/api/v1/users' ? 403 : 200;
				expect([who, path, (await call(who, 'GET', path)).status]).toEqual([who, path, expected]);
			}
	});

	describe('pointer relay', () => {
		const open = async (who = 'admin', id = boardA) =>
			call(who, 'POST', `/api/v1/devices/${id}/pointer`);
		const send = (id: string, events: unknown[], who = 'admin') =>
			call(who, 'POST', `/api/v1/pointer/${id}`, { events });

		test('moves, clicks, drags, scrolls and types on the board', async () => {
			const res = await open();
			expect(res.body).toMatchObject({ state: 'ready', width: 1280, height: 720, x: 640, y: 360 });
			expect((await auditOf('remote.start', boardA)).length).toBeGreaterThan(0);
			board.log.length = 0;
			const { id } = res.body;
			const moved = await send(id, [
				{ t: 'move', x: 10, y: -20.4 },
				{ t: 'click' },
				{ t: 'click', button: 'right' },
				{ t: 'scroll', y: 2 },
				{ t: 'scroll', y: -1 },
				{ t: 'hold' },
				{ t: 'move', x: 48, y: 0 },
				{ t: 'release' },
				{ t: 'to', x: 99_999, y: -5 },
				{ t: 'key', key: 'shift+F5' },
				{ t: 'key', key: 'nonsense' },
				{ t: 'text', text: 'aş' },
				{ t: 'unknown' },
				null
			]);
			expect(moved.body).toMatchObject({ state: 'ready', x: 1279, y: 0 });
			await settled();
			expect(board.log).toEqual([
				...['0:650,340', '1:650,340', '0:650,340', '4:650,340', '0:650,340'],
				...['16:650,340', '0:650,340', '16:650,340', '0:650,340', '8:650,340', '0:650,340'],
				...['1:650,340', '1:674,340', '1:698,340', '0:698,340', '0:1279,0'],
				...['+ffe1', '+ffc2', '-ffc2', '-ffe1', '+61', '-61', '+100015f', '-100015f']
			]);
		});

		test('shows the screen around the pointer and does not load the same area twice', async () => {
			const { id } = (await open()).body;
			const view = async (query: string) => {
				const res = await handle(
					new Request(`http://mobile.test/api/v1/pointer/${id}/view?${query}`, {
						headers: { authorization: `Bearer ${tokens.admin}` }
					})
				);
				expect(res.headers.get('content-type')).toBe('image/png');
				const file = Buffer.from(await res.arrayBuffer());
				const [w, h] = [file.readUInt32BE(16), file.readUInt32BE(20)];
				const raw = inflateSync(file.subarray(41, 41 + file.readUInt32BE(33)));
				const line = 1 + w * 3;
				for (let y = 1; y < h; y++)
					for (let i = 1; i < line; i++) raw[y * line + i] += raw[(y - 1) * line + i];
				const at = (x: number, y: number) => [
					...raw.subarray(y * line + 1 + x * 3, y * line + 4 + x * 3)
				];
				return { w, h, at, region: res.headers.get('x-region') };
			};
			const started = Date.now();
			board.sent = 0;
			const near = await view('w=200&h=100&out=200');
			expect(near).toMatchObject({ w: 200, h: 100, region: '540,310,200,100' });
			for (const [x, y] of [
				[0, 0],
				[199, 99],
				[37, 61]
			]) {
				const v = pixelAt(540 + x, 310 + y);
				expect(near.at(x, y)).toEqual(
					[((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31].map(
						Math.floor
					)
				);
			}
			const first = board.sent;
			expect(first).toBeLessThan(300 * 200);
			await view('w=200&h=100&out=200');
			expect(board.sent).toBe(first);
			expect(await view('w=1280&h=720&out=320')).toMatchObject({
				w: 320,
				h: 180,
				region: '0,0,1280,720'
			});
			// Never by running into the time limit.
			expect(Date.now() - started).toBeLessThan(2000);
		});

		test('belongs to one session, needs the right and closes', async () => {
			const { id } = (await open()).body;
			expect((await open('viewer')).status).toBe(403);
			expect((await open('admin', boardB)).status).toBe(404);
			expect((await send(id, [], 'root')).status).toBe(404);
			await call('root', 'DELETE', `/api/v1/pointer/${id}`);
			expect((await send(id, [])).status).toBe(200);
			// A second board replaces the first.
			const next = (await open('admin', boardA2)).body.id;
			expect((await send(id, [])).body.code).toBe('pointer.gone');
			await settled();
			expect(board.open).toBe(1);
			await call('admin', 'DELETE', `/api/v1/pointer/${next}`);
			await settled();
			expect(board.open).toBe(0);
		});

		test('says why the board refused', async () => {
			board.refuse = 'consent_denied';
			expect((await open()).body).toMatchObject({
				state: 'ended',
				error: 'Tahtadaki kullanıcı izin vermedi.'
			});
		});
	});

	describe('push notifications', () => {
		const token = (c: string) => c.repeat(64);
		const rows = async (t: string) =>
			ctx.db.select().from(ctx.schema.pushDevice).where(eq(ctx.schema.pushDevice.token, t));
		const register = (who: string, body: Json) => call(who, 'POST', '/api/v1/push', body);

		test('a device registers, changes its choice and moves between accounts', async () => {
			expect((await call('viewer', 'GET', '/api/v1/push')).body.device).toBeNull();
			expect((await register('viewer', { token: 'nope', platform: 'ios' })).status).toBe(400);
			expect((await register('viewer', { token: token('a'), platform: 'x' })).status).toBe(400);
			expect((await register('viewer', { token: token('a'), platform: 'ios' })).status).toBe(200);
			await register('viewer', {
				token: token('a'),
				platform: 'ios',
				minSeverity: 'critical',
				resolved: true
			});
			expect((await call('viewer', 'GET', '/api/v1/push')).body.device).toEqual({
				minSeverity: 'critical',
				resolved: true
			});
			// Somebody else signs in on the same phone.
			await register('admin', { token: token('a'), platform: 'ios' });
			expect((await call('viewer', 'GET', '/api/v1/push')).body.device).toBeNull();
			expect(await rows(token('a'))).toHaveLength(1);
			// Apple hands out a new token.
			await register('admin', { token: token('b'), platform: 'ios' });
			expect(await rows(token('a'))).toHaveLength(0);
			await call('admin', 'DELETE', '/api/v1/push');
			expect(await rows(token('b'))).toHaveLength(0);
		});

		test('without a key the test notification says so', async () => {
			expect((await call('admin', 'GET', '/api/v1/push')).body.available).toBe(false);
			const res = await call('admin', 'POST', '/api/v1/push/test');
			expect(res.status).toBe(409);
			expect(res.body.code).toBe('push.unavailable');
		});

		test('signing out ends the notifications', async () => {
			const { body } = await signIn('admin');
			await register(body.token, { token: token('c'), platform: 'ios' });
			expect(await rows(token('c'))).toHaveLength(1);
			await call(body.token, 'POST', '/api/v1/logout');
			expect(await rows(token('c'))).toHaveLength(0);
		});

		test('alerts reach the right devices; dead tokens and the wrong Apple server are handled', async () => {
			const { pushSender, pushTopic } = await import('../../../src/lib/server/core/push');
			await register('admin', { token: token('d'), platform: 'ios' });
			await register('root', { token: token('e'), platform: 'ios' });
			await register('viewer', { token: token('f'), platform: 'ios', minSeverity: 'critical' });
			const sent: { token: string; sandbox: boolean; topic: string }[] = [];
			const sender = pushSender(
				ctx.db,
				{
					async send(m) {
						if (m.token === token('d') && !m.sandbox)
							return { ok: false, status: 400, reason: 'BadDeviceToken' };
						sent.push({ token: m.token, sandbox: m.sandbox, topic: m.topic });
						return { ok: true };
					}
				},
				pushTopic({}),
				() => {}
			);
			const note = (schoolId: string) => ({
				title: 't',
				body: 'b',
				severity: 'warning' as const,
				resolved: false,
				schoolId,
				alertIds: [],
				sound: true
			});
			await sender.send([note(a)]);
			const mine = () => sent.filter((s) => [token('d'), token('e'), token('f')].includes(s.token));
			expect(mine().sort((x, y) => x.token.localeCompare(y.token))).toEqual([
				{ token: token('d'), sandbox: true, topic: 'tr.edu.tebesir.mobile' },
				{ token: token('e'), sandbox: false, topic: 'tr.edu.tebesir.mobile' }
			]);
			expect((await rows(token('d')))[0].sandbox).toBe(true);
			// Another school: only the superadmin.
			sent.length = 0;
			await sender.send([note(b)]);
			expect(mine().map((s) => s.token)).toEqual([token('e')]);
			// The app was deleted from the phone.
			const [root] = await rows(token('e'));
			const gone = pushSender(
				ctx.db,
				{ send: async () => ({ ok: false, status: 410, reason: 'Unregistered' }) },
				pushTopic({}),
				() => {}
			);
			expect(await gone.sendTo(root.sessionId, note(a))).toBe('Unregistered');
			expect(await rows(token('e'))).toHaveLength(0);
			expect(await gone.sendTo(root.sessionId, note(a))).toBe('missing');
		});
	});

	// Last: the board is gone afterwards.
	test('revoking a board cancels its commands and drops its connection', async () => {
		const sent = await call('admin', 'POST', '/api/v1/commands', {
			kind: 'screenshot',
			args: {},
			target: { deviceIds: [boardA2] }
		});
		controls.length = 0;
		const path = `/api/v1/devices/${boardA2}/action`;
		expect((await call('admin', 'POST', path, { action: 'revoke', confirm: 'x' })).body.code).toBe(
			'confirm_mismatch'
		);
		const res = await call('admin', 'POST', path, { action: 'revoke', confirm: `${tag} a2` });
		expect(res.status).toBe(200);
		await settled();
		expect(controls).toContainEqual({ type: 'disconnect', deviceId: boardA2 });
		const { db, schema } = ctx;
		const [cmd] = await db
			.select({ status: schema.command.status })
			.from(schema.command)
			.where(eq(schema.command.id, sent.body.commandIds[0]));
		expect(cmd.status).toBe('cancelled');
		const detail = await call('admin', 'GET', `/api/v1/devices/${boardA2}`);
		expect(detail.status).toBe(200);
		expect(detail.body.can).toMatchObject({ command: false, remote: false, manage: false });
	});
});
