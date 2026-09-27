// Pure helpers for bulk jobs: bucketing command statuses, deriving a job's overall state,
// and compact formatting. Shared by the server loads and the job pages (no server imports).

/** Progress buckets shown on a job. `running` = delivered to the board (sent/acked). */
export const buckets = [
	'succeeded',
	'failed',
	'expired',
	'running',
	'pending',
	'cancelled'
] as const;
export type Bucket = (typeof buckets)[number];

export type JobCounts = Record<Bucket, number> & { total: number };

export const jobStatuses = ['running', 'completed', 'failures', 'cancelled'] as const;
/** running · completed · completed with failures · cancelled (every command cancelled). */
export type JobStatus = (typeof jobStatuses)[number];

export function isJobStatus(value: string | null | undefined): value is JobStatus {
	return !!value && (jobStatuses as readonly string[]).includes(value);
}

export function isBucket(value: string | null | undefined): value is Bucket {
	return !!value && (buckets as readonly string[]).includes(value);
}

/** Map a raw command status to its progress bucket. */
export function bucketOf(status: string): Bucket {
	switch (status) {
		case 'succeeded':
		case 'failed':
		case 'expired':
		case 'cancelled':
			return status;
		case 'sent':
		case 'acked':
			return 'running';
		default:
			return 'pending';
	}
}

/** Raw command statuses that belong to a bucket (for SQL filters). */
export function statusesOf(bucket: Bucket): string[] {
	switch (bucket) {
		case 'running':
			return ['sent', 'acked'];
		case 'pending':
			return ['queued'];
		default:
			return [bucket];
	}
}

export function emptyCounts(): JobCounts {
	return { total: 0, succeeded: 0, failed: 0, expired: 0, running: 0, pending: 0, cancelled: 0 };
}

/** Build counts from a list of command statuses (used for small in-memory sets and tests). */
export function countStatuses(statuses: Iterable<string>): JobCounts {
	const c = emptyCounts();
	for (const s of statuses) {
		c[bucketOf(s)]++;
		c.total++;
	}
	return c;
}

export function deriveJobStatus(c: JobCounts): JobStatus {
	if (c.running + c.pending > 0) return 'running';
	if (c.total > 0 && c.cancelled === c.total) return 'cancelled';
	if (c.failed + c.expired > 0) return 'failures';
	return 'completed';
}

/** Share of commands that reached a terminal state, 0–100. */
export function finishedPercent(c: JobCounts): number {
	if (c.total === 0) return 0;
	return Math.round(((c.total - c.running - c.pending) / c.total) * 100);
}

/** Move one command between buckets after a live status change. Returns a new object. */
export function moveCount(c: JobCounts, from: string, to: string): JobCounts {
	const a = bucketOf(from);
	const b = bucketOf(to);
	if (a === b) return c;
	return { ...c, [a]: Math.max(0, c[a] - 1), [b]: c[b] + 1 };
}

/** Commands a retry should target: the ones that did not succeed and are finished. */
export function isRetryable(status: string): boolean {
	return status === 'failed' || status === 'expired';
}

export function isCancellable(status: string): boolean {
	return status === 'queued' || status === 'sent';
}

/** Locale-neutral elapsed time: `42s`, `3:07`, `1:02:09`. */
export function elapsed(ms: number | null | undefined): string {
	if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
	const total = Math.round(ms / 1000);
	if (total < 60) return `${total}s`;
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** First meaningful line of an error or output, shortened for a table cell. */
export function snippet(text: string | null | undefined, max = 80): string {
	if (!text) return '';
	const line =
		text
			.split('\n')
			.map((l) => l.trim())
			.find(Boolean) ?? '';
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
