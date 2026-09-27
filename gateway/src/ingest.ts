// Batched writes for high-frequency data (metrics, last-seen) so 1000s of boards
// don't turn into 1000s of single-row inserts per minute.
import { inArray, sql as dsql } from 'drizzle-orm';
import { device, deviceMetric } from '../../src/lib/server/db/schema/fleet';
import { db } from './ctx';
import { log } from './log';

type MetricRow = typeof deviceMetric.$inferInsert;

let metrics: MetricRow[] = [];
const lastSeen = new Set<string>();
let timescale = false;

export function queueMetric(row: MetricRow) {
	metrics.push(row);
	if (metrics.length >= 2000) void flush();
}

export function touch(deviceId: string) {
	lastSeen.add(deviceId);
}

export async function flush() {
	const batch = metrics;
	metrics = [];
	const seen = [...lastSeen];
	lastSeen.clear();
	try {
		if (batch.length) await db.insert(deviceMetric).values(batch).onConflictDoNothing();
		if (seen.length) {
			await db.update(device).set({ lastSeenAt: new Date() }).where(inArray(device.id, seen));
		}
	} catch (err) {
		log.error('ingest flush failed', { err: String(err), metrics: batch.length });
	}
}

/** Convert device_metric into a hypertable with retention when TimescaleDB is available. */
export async function ensureTimescale() {
	try {
		await db.execute(dsql`create extension if not exists timescaledb`);
		await db.execute(
			dsql`select create_hypertable('device_metric', 'ts', if_not_exists => true, migrate_data => true)`
		);
		await db.execute(
			dsql`select add_retention_policy('device_metric', interval '30 days', if_not_exists => true)`
		);
		timescale = true;
		log.info('timescaledb enabled for device_metric');
	} catch (err) {
		log.warn('timescaledb unavailable; device_metric stays a plain table', { err: String(err) });
	}
}

/** Retention fallback for plain Postgres (TimescaleDB handles it with a policy). */
export async function pruneMetrics() {
	if (timescale) return;
	await db.execute(dsql`delete from device_metric where ts < now() - interval '30 days'`);
}
