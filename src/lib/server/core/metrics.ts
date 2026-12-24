// A board's telemetry averaged into chart buckets. Shared by the web board page and the mobile API.
import { and, eq, sql } from 'drizzle-orm';
import { rangeSpec, type ChartRange } from '../../components/devices/metrics';
import type { Db } from '../db/client';
import { deviceMetric } from '../db/schema';

export async function metricSeries(db: Db, deviceId: string, range: ChartRange) {
	const spec = rangeSpec[range];
	// Inline the (constant, integer) bucket size: a bound parameter would make the SELECT and
	// GROUP BY expressions differ and Postgres would reject the query.
	const bucket = sql`date_bin(${sql.raw(`'${Math.trunc(spec.bucketMinutes)} minutes'`)}::interval, ${deviceMetric.ts}, timestamptz '2000-01-01')`;
	const rows = await db
		.select({
			t: sql<number>`extract(epoch from ${bucket}) * 1000`.mapWith(Number),
			cpu: sql<number>`round(avg(${deviceMetric.cpuPct})::numeric, 1)`.mapWith(Number),
			mem: sql<number>`round(avg(${deviceMetric.memPct})::numeric, 1)`.mapWith(Number),
			disk: sql<number>`round(avg(${deviceMetric.diskPct})::numeric, 1)`.mapWith(Number),
			temp: sql<number | null>`round(avg(${deviceMetric.tempC})::numeric, 1)`
		})
		.from(deviceMetric)
		.where(
			and(
				eq(deviceMetric.deviceId, deviceId),
				sql`${deviceMetric.ts} > now() - ${`${spec.hours} hours`}::interval`
			)
		)
		.groupBy(bucket)
		.orderBy(bucket);
	return rows.map((r) => ({ ...r, temp: r.temp == null ? null : Number(r.temp) }));
}
