// Presentation layout for the demo data. Idempotent — run it again after new simulated
// boards enroll so they get placed into empty classrooms.
//
//   bun run demo:layout            # layout + prints an enrollment token for the second school
//
// - "Demo Anadolu Lisesi": 3 blocks of classrooms; live (agent-backed) boards are placed
//   into rooms, 4 of the non-connectable sample boards stay as offline examples.
// - "Atatürk Ortaokulu": a second school so the multi-school views have content.
// - 24h of metric history for live boards, a lab group, a power schedule and an email channel.
import { and, eq, inArray, isNotNull, isNull, like, notInArray } from 'drizzle-orm';
import { randomToken, sha256Hex } from '../src/lib/server/core/crypto';
import { createDb } from '../src/lib/server/db/client';
import {
	device,
	deviceGroup,
	deviceGroupMember,
	deviceMetric,
	enrollmentToken,
	notificationChannel,
	powerScheduleTable,
	room,
	school
} from '../src/lib/server/db/schema';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const { db, client } = createDb(process.env.DATABASE_URL, { onnotice: () => {} });

type RoomSpec = { name: string; block: string; floor: number };
const specs = (block: string, floor: number, names: string[]): RoomSpec[] =>
	names.map((name) => ({ name, block, floor }));

const lise: RoomSpec[] = [
	...specs('A Blok', 1, ['9-A', '9-B', '9-C', '9-D']),
	...specs('A Blok', 2, ['10-A', '10-B', '10-C', '10-D']),
	...specs('A Blok', 3, ['11-A', '11-B', '11-C', '11-D']),
	...specs('B Blok', 1, ['12-A', '12-B', '12-C']),
	...specs('B Blok', 2, ['Kütüphane', 'Konferans Salonu', 'Rehberlik']),
	...specs('Laboratuvar Blok', 1, ['Fizik Lab', 'Kimya Lab', 'Biyoloji Lab']),
	...specs('Laboratuvar Blok', 2, ['BT Sınıfı'])
];
/** Rooms reserved for the offline sample boards. */
const sampleRooms = ['9-D', '11-C', '12-C', 'Biyoloji Lab'];

const ortaokul: RoomSpec[] = [
	...specs('Ana Bina', 1, ['5-A', '5-B', '6-A', '6-B']),
	...specs('Ana Bina', 2, ['7-A', '7-B', '8-A', '8-B']),
	...specs('Ek Bina', 1, ['Fen Lab', 'Müzik Sınıfı', 'Görsel Sanatlar'])
];

async function ensureSchool(values: typeof school.$inferInsert) {
	const [existing] = await db.select().from(school).where(eq(school.code, values.code!));
	if (existing) return existing;
	const [created] = await db.insert(school).values(values).returning();
	return created;
}

async function ensureRooms(schoolId: string, wanted: RoomSpec[]) {
	const current = await db.select().from(room).where(eq(room.schoolId, schoolId));
	for (const spec of wanted) {
		const found = current.find((r) => r.name === spec.name);
		if (found) {
			if (found.block !== spec.block || found.floor !== spec.floor) {
				await db
					.update(room)
					.set({ block: spec.block, floor: spec.floor })
					.where(eq(room.id, found.id));
			}
		} else {
			await db.insert(room).values({ schoolId, ...spec });
		}
	}
	return db.select().from(room).where(eq(room.schoolId, schoolId));
}

/** Put unassigned live boards into rooms that have no board yet (in spec order). */
async function placeLiveBoards(schoolId: string, wanted: RoomSpec[], reserved: string[]) {
	const rooms = await db.select().from(room).where(eq(room.schoolId, schoolId));
	const boards = await db
		.select({ id: device.id, roomId: device.roomId })
		.from(device)
		.where(and(eq(device.schoolId, schoolId), isNull(device.revokedAt)));
	const occupied = new Set(boards.map((b) => b.roomId).filter(Boolean));
	const free = wanted
		.filter((s) => !reserved.includes(s.name))
		.map((s) => rooms.find((r) => r.name === s.name)!)
		.filter((r) => !occupied.has(r.id));

	const unassigned = await db
		.select({ id: device.id })
		.from(device)
		.where(
			and(
				eq(device.schoolId, schoolId),
				isNull(device.roomId),
				isNotNull(device.publicKey),
				isNull(device.revokedAt)
			)
		);
	// More boards than rooms: double up in the largest rooms (conference hall / library).
	const overflow = rooms.filter((r) =>
		['Konferans Salonu', 'Kütüphane', 'Müzik Sınıfı'].includes(r.name)
	);
	let placed = 0;
	for (const [i, b] of unassigned.entries()) {
		const target = free[i] ?? overflow[(i - free.length) % Math.max(overflow.length, 1)];
		if (!target) break;
		await db
			.update(device)
			.set({ roomId: target.id, name: `${target.name} tahtası` })
			.where(eq(device.id, b.id));
		placed++;
	}
	return placed;
}

// ---------------------------------------------------------------------------

const lisesi = await ensureSchool({
	name: 'Demo Anadolu Lisesi',
	code: '999999',
	city: 'Ankara',
	district: 'Çankaya'
});
await db
	.update(school)
	.set({
		address: 'Kızılay Mah. Okul Sok. No:1',
		contactName: 'Selin Aydın',
		contactPhone: '0312 555 01 01'
	})
	.where(eq(school.id, lisesi.id));
const liseRooms = await ensureRooms(lisesi.id, lise);

// Keep 4 sample (agent-less) boards as offline examples, including the one with a full disk.
const samples = await db
	.select({ id: device.id, telemetry: device.telemetry })
	.from(device)
	.where(and(eq(device.schoolId, lisesi.id), like(device.serial, 'SAMPLE-%')));
if (samples.length > sampleRooms.length) {
	const byDisk = [...samples].sort(
		(a, b) =>
			(b.telemetry ? b.telemetry.diskUsedGb / b.telemetry.diskTotalGb : 0) -
			(a.telemetry ? a.telemetry.diskUsedGb / a.telemetry.diskTotalGb : 0)
	);
	const keep = byDisk.slice(0, sampleRooms.length).map((s) => s.id);
	await db.delete(device).where(and(like(device.serial, 'SAMPLE-%'), notInArray(device.id, keep)));
	console.log(`removed ${samples.length - keep.length} sample boards`);
}
const kept = await db
	.select({ id: device.id })
	.from(device)
	.where(and(eq(device.schoolId, lisesi.id), like(device.serial, 'SAMPLE-%')));
for (const [i, s] of kept.entries()) {
	const r = liseRooms.find((x) => x.name === sampleRooms[i])!;
	await db
		.update(device)
		.set({ roomId: r.id, name: `${r.name} tahtası`, status: 'offline' })
		.where(eq(device.id, s.id));
}
console.log(
	`placed ${await placeLiveBoards(lisesi.id, lise, sampleRooms)} live boards in ${lisesi.name}`
);

// Second school
const orta = await ensureSchool({
	name: 'Atatürk Ortaokulu',
	code: '888888',
	city: 'Ankara',
	district: 'Keçiören',
	address: 'Atatürk Cad. No:23',
	contactName: 'Murat Kılıç',
	contactPhone: '0312 555 02 02'
});
await ensureRooms(orta.id, ortaokul);
console.log(`placed ${await placeLiveBoards(orta.id, ortaokul, [])} live boards in ${orta.name}`);

// Metric history (24h, 5-minute steps) for live boards, skipping the last 10 minutes
// so real telemetry takes over seamlessly.
const live = await db
	.select({ id: device.id, telemetry: device.telemetry })
	.from(device)
	.where(and(isNotNull(device.publicKey), isNull(device.revokedAt)));
const now = Date.now();
for (const [i, d] of live.entries()) {
	const disk = d.telemetry ? (d.telemetry.diskUsedGb / d.telemetry.diskTotalGb) * 100 : 45;
	const rows = [];
	for (let t = 288; t >= 2; t--) {
		const ts = new Date(now - t * 300_000);
		const hour = ts.getHours() + ts.getMinutes() / 60;
		const inClass = hour >= 8 && hour <= 17.5; // busier during lessons
		const base = inClass ? 28 : 6;
		rows.push({
			deviceId: d.id,
			ts,
			cpuPct: Math.max(1, base + Math.sin(t / 7 + i) * (inClass ? 14 : 3) + ((t * 13 + i) % 7)),
			memPct: (inClass ? 48 : 30) + Math.cos(t / 11 + i) * 6,
			diskPct: disk,
			tempC: (inClass ? 56 : 44) + Math.sin(t / 9 + i) * 4,
			load1: inClass ? 0.9 + (i % 3) * 0.3 : 0.2
		});
	}
	await db.insert(deviceMetric).values(rows).onConflictDoNothing();
}
console.log(`backfilled metrics for ${live.length} live boards`);

// Lab group
let [labs] = await db
	.select()
	.from(deviceGroup)
	.where(and(eq(deviceGroup.schoolId, lisesi.id), eq(deviceGroup.name, 'Laboratuvarlar')));
labs ??= (
	await db
		.insert(deviceGroup)
		.values({ name: 'Laboratuvarlar', color: 'info', schoolId: lisesi.id })
		.returning()
)[0];
const labRooms = liseRooms.filter((r) => r.block === 'Laboratuvar Blok').map((r) => r.id);
const labBoards = await db
	.select({ id: device.id })
	.from(device)
	.where(inArray(device.roomId, labRooms));
if (labBoards.length) {
	await db
		.insert(deviceGroupMember)
		.values(labBoards.map((b) => ({ groupId: labs.id, deviceId: b.id })))
		.onConflictDoNothing();
}

// Power schedule: lessons on weekdays, off at weekends and national holidays
const [existingSchedule] = await db
	.select()
	.from(powerScheduleTable)
	.where(eq(powerScheduleTable.name, 'Ders saatleri'));
if (!existingSchedule) {
	await db.insert(powerScheduleTable).values({
		name: 'Ders saatleri',
		schoolId: lisesi.id,
		schedule: {
			enabled: true,
			timezone: 'Europe/Istanbul',
			days: [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
				weekday === 0 || weekday === 6
					? { weekday, on: null, off: '18:00' }
					: { weekday, on: '07:45', off: '17:30' }
			),
			holidays: ['2026-10-29', '2027-01-01', '2027-04-23', '2027-05-01', '2027-05-19']
		}
	});
}

// Email channel
const [channel] = await db
	.select()
	.from(notificationChannel)
	.where(eq(notificationChannel.name, 'BT ekibi'));
if (!channel) {
	await db.insert(notificationChannel).values({
		name: 'BT ekibi',
		kind: 'email',
		config: { to: ['bt@demoanadolu.k12.tr', 'selin.aydin@demoanadolu.k12.tr'] }
	});
}

// Enrollment token for the second school, only while it has no boards yet
// (the plain token can't be recovered later, so print it the first time).
const [ortaBoard] = await db
	.select({ id: device.id })
	.from(device)
	.where(eq(device.schoolId, orta.id));
if (!ortaBoard) {
	const token = randomToken();
	await db.insert(enrollmentToken).values({
		tokenHash: sha256Hex(token),
		label: 'Atatürk Ortaokulu kurulum',
		schoolId: orta.id,
		maxUses: 50,
		expiresAt: new Date(now + 7 * 24 * 3600_000)
	});
	console.log(`second school token: ${token}`);
}

await client.end();
