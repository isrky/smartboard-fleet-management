// Bootstrap: first superadmin, a demo school with rooms, default alert rules and an
// enrollment token. Idempotent. Usage:
//   bun run seed -- --email admin@okul.k12.tr --password 'secret123' [--demo]
import { hashPassword } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';
import { parseArgs } from 'node:util';
import { randomToken, sha256Hex } from '../src/lib/server/core/crypto';
import { createDb } from '../src/lib/server/db/client';
import {
	account,
	alert,
	alertRule,
	command,
	device,
	deviceEvent,
	deviceMetric,
	devicePackage,
	deviceUpgradable,
	enrollmentToken,
	room,
	school,
	user
} from '../src/lib/server/db/schema';

const { values } = parseArgs({
	options: {
		email: { type: 'string' },
		password: { type: 'string' },
		name: { type: 'string', default: 'Sistem Yöneticisi' },
		demo: { type: 'boolean', default: false },
		/** Insert N sample boards with telemetry/history (UI development without agents). */
		'sample-boards': { type: 'string' }
	}
});

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const { db, client } = createDb(process.env.DATABASE_URL, { onnotice: () => {} });

if (values.email) {
	if (!values.password || values.password.length < 8)
		throw new Error('--password (8+ chars) required');
	const [existing] = await db.select().from(user).where(eq(user.email, values.email));
	if (existing) {
		console.log(`user ${values.email} already exists`);
	} else {
		const id = crypto.randomUUID();
		await db.insert(user).values({
			id,
			name: values.name!,
			email: values.email,
			emailVerified: true,
			role: 'superadmin'
		});
		await db.insert(account).values({
			id: crypto.randomUUID(),
			userId: id,
			accountId: id,
			providerId: 'credential',
			password: await hashPassword(values.password),
			createdAt: new Date(),
			updatedAt: new Date()
		});
		console.log(`created superadmin ${values.email}`);
	}
}

const rules = await db.select().from(alertRule);
if (!rules.length) {
	await db.insert(alertRule).values([
		{ name: 'Tahta çevrimdışı', kind: 'offline', threshold: 30, severity: 'warning' },
		{ name: 'Disk dolmak üzere', kind: 'disk_high', threshold: 90, severity: 'critical' },
		{
			name: 'Yüksek sıcaklık',
			kind: 'temp_high',
			threshold: 85,
			durationMin: 10,
			severity: 'warning'
		},
		{
			name: 'Sürekli yüksek CPU',
			kind: 'cpu_high',
			threshold: 95,
			durationMin: 15,
			severity: 'info'
		}
	]);
	console.log('created default alert rules');
}

if (values.demo) {
	let [demo] = await db.select().from(school).where(eq(school.code, '999999'));
	if (!demo) {
		[demo] = await db
			.insert(school)
			.values({ name: 'Demo Anadolu Lisesi', code: '999999', city: 'Ankara', district: 'Çankaya' })
			.returning();
		await db.insert(room).values(
			['9-A', '9-B', '10-A', '10-B', '11-A', '12-A', 'Fizik Lab', 'Kütüphane'].map((name, i) => ({
				schoolId: demo.id,
				name,
				block: i < 6 ? 'A Blok' : 'B Blok',
				floor: Math.floor(i / 3) + 1
			}))
		);
		console.log('created demo school');
	}
	const token = randomToken();
	await db.insert(enrollmentToken).values({
		tokenHash: sha256Hex(token),
		label: 'seed',
		schoolId: demo.id,
		maxUses: 1000,
		expiresAt: new Date(Date.now() + 30 * 24 * 3600_000)
	});
	console.log(`enrollment token (valid 30 days, 1000 uses): ${token}`);
}

if (values['sample-boards']) {
	const n = Number(values['sample-boards']);
	const [demo] = await db.select().from(school).where(eq(school.code, '999999'));
	if (!demo) throw new Error('run with --demo first');
	const rooms = await db.select().from(room).where(eq(room.schoolId, demo.id));
	const teachers = ['ayse.yilmaz', 'mehmet.kaya', 'zeynep.demir', 'ali.celik', null, null];
	const pkgs = [
		'eta-register',
		'eta-qr-login',
		'firefox-esr',
		'libreoffice-calc',
		'libreoffice-impress',
		'vlc',
		'gimp',
		'pardus-software'
	];
	const now = Date.now();
	for (let i = 0; i < n; i++) {
		const r = rooms[i % rooms.length];
		const online = i % 5 !== 3;
		const teacher = online ? teachers[i % teachers.length] : null;
		const diskTotal = 118;
		const diskUsed = 30 + ((i * 17) % 80);
		const telemetry = {
			cpuPct: 5 + ((i * 13) % 60),
			load1: 0.3 + (i % 4) * 0.4,
			memUsedMb: 1800 + ((i * 331) % 5000),
			memTotalMb: 8192,
			diskUsedGb: diskUsed,
			diskTotalGb: diskTotal,
			tempC: 42 + ((i * 7) % 40),
			uptimeSec: 3600 * (1 + (i % 9)),
			activeUser: teacher,
			screenOn: online ? i % 4 !== 0 : null,
			volumePct: 40 + (i % 5) * 10,
			net: [
				{
					iface: 'enp1s0',
					ip: `10.12.3.${40 + i}`,
					mac: `00:1a:2b:3c:4d:${(16 + i).toString(16).padStart(2, '0')}`
				}
			]
		};
		const [d] = await db
			.insert(device)
			.values({
				schoolId: demo.id,
				roomId: r.id,
				name: `${r.name} tahtası`,
				hostname: `etap-${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}-${i}`,
				serial: `SAMPLE-${String(i).padStart(4, '0')}`,
				macs: [telemetry.net[0].mac],
				publicKey: null,
				agentVersion: i % 6 === 0 ? '0.1.0' : '0.2.0',
				osPrettyName: i % 7 === 0 ? 'Pardus ETAP 23.2' : 'Pardus ETAP 23.4',
				etapVersion: i % 7 === 0 ? '23.2' : '23.4',
				kernel: '6.1.0-28-amd64',
				displayServer: 'x11',
				capabilities: ['vnc', 'screenshot', 'brightness'],
				status: online ? 'online' : 'offline',
				lastSeenAt: new Date(online ? now - 20_000 : now - (i + 1) * 3_600_000),
				lastIp: telemetry.net[0].ip,
				bootTime: new Date(now - telemetry.uptimeSec * 1000),
				hardware: {
					vendor: i % 2 ? 'Vestel' : 'Arçelik',
					model: i % 2 ? 'ETAP 65" Gen3' : 'ETAP 75" Gen4',
					serial: `SAMPLE-${String(i).padStart(4, '0')}`,
					cpuModel: 'Intel(R) Core(TM) i5-8250U',
					cpuCores: 8,
					memTotalMb: 8192,
					diskTotalGb: diskTotal,
					resolution: '3840x2160'
				},
				telemetry,
				upgradableCount: i % 3 === 0 ? 2 : 0,
				notes: null
			})
			.returning({ id: device.id });
		// 6 hours of metrics every 5 minutes
		const rows = [];
		for (let t = 72; t >= 0; t--) {
			rows.push({
				deviceId: d.id,
				ts: new Date(now - t * 300_000),
				cpuPct: Math.max(1, telemetry.cpuPct + Math.sin(t / 4 + i) * 15),
				memPct: (telemetry.memUsedMb / telemetry.memTotalMb) * 100 + Math.cos(t / 6) * 5,
				diskPct: (diskUsed / diskTotal) * 100,
				tempC: telemetry.tempC + Math.sin(t / 5) * 4,
				load1: telemetry.load1
			});
		}
		await db.insert(deviceMetric).values(rows).onConflictDoNothing();
		await db
			.insert(devicePackage)
			.values(pkgs.map((name, k) => ({ deviceId: d.id, name, version: `1.${k}.${i % 3}` })));
		if (i % 3 === 0) {
			await db.insert(deviceUpgradable).values([
				{ deviceId: d.id, name: 'firefox-esr', current: '128.3.0esr-1', candidate: '128.4.0esr-1' },
				{
					deviceId: d.id,
					name: 'libreoffice-calc',
					current: '7.4.7-1',
					candidate: '7.4.7-1+deb12u5'
				}
			]);
		}
		await db.insert(deviceEvent).values([
			{
				deviceId: d.id,
				ts: new Date(now - telemetry.uptimeSec * 1000),
				kind: 'boot',
				message: 'Board started',
				data: null
			},
			...(teacher
				? [
						{
							deviceId: d.id,
							ts: new Date(now - 1_800_000),
							kind: 'login',
							message: `${teacher} logged in`,
							data: null
						}
					]
				: [])
		]);
		await db.insert(command).values({
			deviceId: d.id,
			kind: 'message',
			args: { title: 'Duyuru', body: 'Veli toplantısı 15:00', style: 'toast', durationSec: 10 },
			status: online ? 'succeeded' : 'expired',
			progress: 100,
			result: online ? { exitCode: 0, output: '', error: null, data: null } : null,
			deadline: new Date(now - 3_000_000),
			createdAt: new Date(now - 3_600_000),
			finishedAt: new Date(now - 3_590_000)
		});
		if (!online) {
			const [rule] = await db.select().from(alertRule).where(eq(alertRule.kind, 'offline'));
			if (rule) {
				await db
					.insert(alert)
					.values({
						ruleId: rule.id,
						deviceId: d.id,
						severity: rule.severity,
						message: `Offline for ${(i + 1) * 60} min`
					})
					.onConflictDoNothing();
			}
		}
	}
	console.log(`inserted ${n} sample boards (not connectable: no public key)`);
}

await client.end();
