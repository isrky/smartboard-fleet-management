import type { AlertKind } from '../db/schema/fleet';

/** Everything the rule engine needs to know about one device at evaluation time. */
export type DeviceFacts = {
	deviceId: string;
	status: 'online' | 'offline';
	lastSeenAt: Date | null;
	diskPct: number | null;
	upgradableCount: number;
	/** Averages over the rule's duration window; null if too few samples. */
	avg: { cpuPct: number; memPct: number; tempC: number | null } | null;
	forbiddenInstalled: string[];
};

export type RuleLike = { kind: AlertKind; threshold: number; durationMin: number };

export type Verdict = { firing: boolean; message: string };

export function evaluateRule(rule: RuleLike, f: DeviceFacts, now: Date): Verdict {
	const no = { firing: false, message: '' };
	switch (rule.kind) {
		case 'offline': {
			if (f.status !== 'offline') return no;
			const minutes = f.lastSeenAt ? (now.getTime() - f.lastSeenAt.getTime()) / 60_000 : Infinity;
			const limit = rule.threshold || rule.durationMin;
			return minutes >= limit
				? { firing: true, message: `Offline for ${Math.round(Math.min(minutes, 1e6))} min` }
				: no;
		}
		case 'cpu_high':
			return f.status === 'online' && f.avg && f.avg.cpuPct >= rule.threshold
				? { firing: true, message: `CPU ${f.avg.cpuPct.toFixed(0)}% for ${rule.durationMin} min` }
				: no;
		case 'mem_high':
			return f.status === 'online' && f.avg && f.avg.memPct >= rule.threshold
				? {
						firing: true,
						message: `Memory ${f.avg.memPct.toFixed(0)}% for ${rule.durationMin} min`
					}
				: no;
		case 'temp_high':
			return f.status === 'online' && f.avg?.tempC != null && f.avg.tempC >= rule.threshold
				? { firing: true, message: `Temperature ${f.avg.tempC.toFixed(0)}°C` }
				: no;
		case 'disk_high':
			return f.diskPct != null && f.diskPct >= rule.threshold
				? { firing: true, message: `Disk ${f.diskPct.toFixed(0)}% full` }
				: no;
		case 'updates_pending':
			return f.upgradableCount > rule.threshold
				? { firing: true, message: `${f.upgradableCount} updates pending` }
				: no;
		case 'forbidden_package':
			return f.forbiddenInstalled.length > 0
				? { firing: true, message: `Forbidden packages: ${f.forbiddenInstalled.join(', ')}` }
				: no;
	}
}
