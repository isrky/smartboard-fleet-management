// Health numbers derived from a board's telemetry snapshot or a live telemetry event.
import type { TelemetrySnapshot } from '../../server/db/schema/fleet';

export type Metrics = {
	cpuPct: number;
	memPct: number;
	diskPct: number;
	tempC: number | null;
	activeUser: string | null;
};

export const DISK_HIGH_PCT = 90;
export const TEMP_HIGH_C = 80;
export const CPU_HIGH_PCT = 90;
export const MEM_HIGH_PCT = 90;

function pct(used: number, total: number): number {
	if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
	return Math.min(100, Math.max(0, (used / total) * 100));
}

export function metricsFromSnapshot(t: TelemetrySnapshot | null | undefined): Metrics | null {
	if (!t) return null;
	return {
		cpuPct: Math.min(100, Math.max(0, t.cpuPct)),
		memPct: pct(t.memUsedMb, t.memTotalMb),
		diskPct: pct(t.diskUsedGb, t.diskTotalGb),
		tempC: t.tempC,
		activeUser: t.activeUser
	};
}

export type MetricFlags = { cpu: boolean; mem: boolean; disk: boolean; temp: boolean };

export function metricFlags(m: Metrics | null): MetricFlags {
	return {
		cpu: !!m && m.cpuPct > CPU_HIGH_PCT,
		mem: !!m && m.memPct > MEM_HIGH_PCT,
		disk: !!m && m.diskPct > DISK_HIGH_PCT,
		temp: !!m && m.tempC != null && m.tempC > TEMP_HIGH_C
	};
}

export const chartRanges = ['6h', '24h', '7d'] as const;
export type ChartRange = (typeof chartRanges)[number];

/** Look-back window and server-side bucket size for each chart range (~72–168 points). */
export const rangeSpec: Record<ChartRange, { hours: number; bucketMinutes: number }> = {
	'6h': { hours: 6, bucketMinutes: 5 },
	'24h': { hours: 24, bucketMinutes: 15 },
	'7d': { hours: 168, bucketMinutes: 60 }
};

export function parseRange(v: string | null): ChartRange {
	return chartRanges.includes(v as ChartRange) ? (v as ChartRange) : '6h';
}
