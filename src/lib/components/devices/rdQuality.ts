// Adaptive remote desktop quality. We own the tunnel WebSocket, so we can time how long each
// screen update takes to arrive ("burst drain time") and move noVNC's Tight quality/compression
// levels along a ladder: step down quickly when updates crawl, step back up slowly when they
// arrive fast again.

export const LEVELS = [
	{ quality: 1, compression: 9 },
	{ quality: 3, compression: 7 },
	{ quality: 5, compression: 5 },
	{ quality: 7, compression: 3 },
	{ quality: 8, compression: 2 }
] as const;

export const MAX_LEVEL = LEVELS.length - 1;

export type QualityMode = 'auto' | 'speed' | 'balanced' | 'quality';
export const QUALITY_MODES: QualityMode[] = ['auto', 'speed', 'balanced', 'quality'];

const FIXED: Record<Exclude<QualityMode, 'auto'>, number> = { speed: 0, balanced: 2, quality: 4 };
export const DEFAULT_LEVEL = FIXED.balanced;

// A burst is a run of tunnel messages that belong to one screen update.
const BURST_GAP_MS = 150;
// The agent reads x11vnc in 32 KiB chunks: a big chunk means more data was already waiting, so on
// a slow link the burst continues even across a long gap.
const FULL_CHUNK = 16 * 1024;
const FULL_CHUNK_GAP_MS = 5000;
// Cursor moves and small damage say nothing about the link.
const MIN_BURST_BYTES = 32 * 1024;

const SLOW_MS = 600;
const VERY_SLOW_MS = 1500;
const FAST_MS = 200;
const DOWN_COOLDOWN_MS = 3000;
const UP_COOLDOWN_MS = 10_000;
const UP_WINDOW_MS = 15_000;
const UP_MIN_FAST = 4;

export function isQualityMode(v: unknown): v is QualityMode {
	return typeof v === 'string' && (QUALITY_MODES as string[]).includes(v);
}

export function clampLevel(level: number): number {
	return Math.min(MAX_LEVEL, Math.max(0, Math.round(level)));
}

export function createQualityController(opts: {
	onChange: (level: number) => void;
	mode?: QualityMode;
	level?: number;
}) {
	let mode: QualityMode = opts.mode ?? 'auto';
	let level = mode === 'auto' ? clampLevel(opts.level ?? DEFAULT_LEVEL) : FIXED[mode];
	let lastChange = -Infinity;

	let burst: {
		start: number;
		last: number;
		bytes: number;
		lastSize: number;
		judged: boolean;
	} | null = null;
	let slowStreak = 0;
	let fast: number[] = [];

	function reset(t: number) {
		lastChange = t;
		slowStreak = 0;
		fast = [];
		burst = null;
	}

	function set(next: number, t: number) {
		next = clampLevel(next);
		reset(t);
		if (next === level) return;
		level = next;
		opts.onChange(level);
	}

	function judge(duration: number, bytes: number, end: number) {
		if (mode !== 'auto' || bytes < MIN_BURST_BYTES) return;
		if (duration > SLOW_MS) {
			slowStreak++;
			fast = [];
			if ((duration > VERY_SLOW_MS || slowStreak >= 2) && end - lastChange >= DOWN_COOLDOWN_MS) {
				if (level > 0) set(level - 1, end);
				else slowStreak = 0;
			}
			return;
		}
		slowStreak = 0;
		if (duration >= FAST_MS) return;
		fast = fast.filter((f) => end - f <= UP_WINDOW_MS);
		fast.push(end);
		if (fast.length >= UP_MIN_FAST && end - lastChange >= UP_COOLDOWN_MS && level < MAX_LEVEL) {
			set(level + 1, end);
		}
	}

	function continues(t: number) {
		if (!burst) return false;
		const gap = t - burst.last;
		return gap < BURST_GAP_MS || (burst.lastSize >= FULL_CHUNK && gap < FULL_CHUNK_GAP_MS);
	}

	function close() {
		if (!burst) return;
		const b = burst;
		burst = null;
		if (!b.judged) judge(b.last - b.start, b.bytes, b.last);
	}

	return {
		get level() {
			return level;
		},
		get mode() {
			return mode;
		},
		setMode(next: QualityMode, t: number) {
			mode = next;
			if (next !== 'auto') set(FIXED[next], t);
			else reset(t);
		},
		/** Feed every message received on the tunnel socket. */
		observe(bytes: number, t: number) {
			if (continues(t)) {
				burst!.last = t;
				burst!.bytes += bytes;
				burst!.lastSize = bytes;
			} else {
				close();
				burst = { start: t, last: t, bytes, lastSize: bytes, judged: false };
			}
		},
		/** Call periodically: closes finished bursts and catches updates that are still crawling in. */
		tick(t: number) {
			if (!burst) return;
			if (!continues(t)) return close();
			if (!burst.judged && burst.bytes >= MIN_BURST_BYTES && t - burst.start > VERY_SLOW_MS) {
				burst.judged = true;
				judge(t - burst.start, burst.bytes, t);
			}
		}
	};
}

export type QualityController = ReturnType<typeof createQualityController>;
