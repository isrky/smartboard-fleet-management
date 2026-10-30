// Live screen previews ("thumbs") for the console.
//
// Periodic tile previews cannot use the regular command path: every screenshot would be a
// command row, a ~700 KB PNG in Postgres and a job-queue entry. Instead the console asks for
// a frame and the gateway sends an *ephemeral* cmd straight to the agent's socket. The agent
// never acks it to the database (no row exists) and the result lands here, in memory, keyed by
// device. Frames are capped in count and size and are dropped when the agent disconnects.
import { randomUUID } from 'node:crypto';
import { agents, sendTo } from './registry';

export type Frame = {
	body: Uint8Array<ArrayBuffer>;
	mime: string;
	/** Epoch ms when the board produced the frame. */
	at: number;
};

export type ThumbOptions = {
	/** Downscale target in CSS pixels; the agent renders this wide. */
	width: number;
	quality: number;
	/** A frame at least this fresh is returned without asking the board again. */
	maxAgeMs: number;
};

/** Keep the cache small: one frame per board, oldest evicted first. */
const MAX_DEVICES = 160;
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** How long to wait for the agent before giving up on a frame. */
const PENDING_MS = 8000;
/** After a failed or timed-out capture, wait this long before trying the board again. */
const RETRY_MS = 10_000;
/** Captures in flight across the fleet; the rest get a stale/empty answer and retry on the next tick. */
const MAX_INFLIGHT = 8;
/**
 * Per-device capture budget. Full-size PNGs (older agents, or Wayland boards without ffmpeg)
 * are several hundred KB, so the interval is derived from the last frame size: ~48 KB/s per
 * board, never slower than every 20 s. Tiles ask for a frame once a minute, so the budget
 * only bites when several people watch the same page or when the board page polls every 5 s.
 */
const BYTES_PER_SECOND = 48_000;
const MIN_INTERVAL_MS = 250;
const MAX_INTERVAL_MS = 20_000;

const frames = new Map<string, Frame>();
/** Earliest time the next capture may start for a device. */
const nextAt = new Map<string, number>();
const inflight = new Set<string>();
const pending = new Map<
	string,
	{
		deviceId: string;
		timer: ReturnType<typeof setTimeout>;
		resolve: (frame: Frame | null) => void;
	}
>();

/** The frame we have, fresh or not. */
export function cachedFrame(deviceId: string): Frame | null {
	return frames.get(deviceId) ?? null;
}

/**
 * Resolve a frame for a device, capturing one when the cache is too old. Returns the previous
 * frame when a capture is already running (or when the per-device budget says "not yet"), so
 * the caller always has something to show.
 *
 * A caller that asks for a deliberately slow refresh (the board page polls every 5 s) is not
 * held back by the byte budget: one open board page is a single stream, and it is the caller
 * that promised the user a fresh picture.
 */
export async function thumbFrame(deviceId: string, opts: ThumbOptions): Promise<Frame | null> {
	const now = Date.now();
	const cached = frames.get(deviceId) ?? null;
	if (cached && now - cached.at <= opts.maxAgeMs) return cached;
	const patient = opts.maxAgeMs >= 4000;
	if (!patient && now < (nextAt.get(deviceId) ?? 0)) return cached;
	if (inflight.has(deviceId) || inflight.size >= MAX_INFLIGHT) return cached;
	const ws = agents.get(deviceId);
	if (!ws) return cached;

	const commandId = randomUUID();
	inflight.add(deviceId);
	const frame = await new Promise<Frame | null>((resolve) => {
		const timer = setTimeout(() => {
			pending.delete(commandId);
			inflight.delete(deviceId);
			// Back off so a board that cannot capture (no display, broken tool) is not asked
			// again on every tick.
			nextAt.set(deviceId, Date.now() + RETRY_MS);
			resolve(frames.get(deviceId) ?? null);
		}, PENDING_MS);
		pending.set(commandId, {
			deviceId,
			timer,
			resolve: (f) => {
				clearTimeout(timer);
				inflight.delete(deviceId);
				resolve(f ?? frames.get(deviceId) ?? null);
			}
		});
		try {
			sendTo(ws, 'cmd', {
				commandId,
				kind: 'screenshot',
				args: { thumb: { width: opts.width, quality: opts.quality } },
				deadline: now + PENDING_MS + 12_000
			});
		} catch {
			pending.delete(commandId);
			clearTimeout(timer);
			inflight.delete(deviceId);
			resolve(cached);
		}
	});
	return frame;
}

/**
 * Take a screenshot result out of the pending map. Returns false when the id does not belong
 * to a live preview, i.e. when the regular command path should handle it.
 */
export function settleThumb(commandId: string, data: Record<string, unknown> | null): boolean {
	const p = pending.get(commandId);
	if (!p) return false;
	pending.delete(commandId);
	const frame = toFrame(data);
	if (frame) remember(p.deviceId, frame);
	else nextAt.set(p.deviceId, Date.now() + RETRY_MS);
	p.resolve(frame);
	return true;
}

/** True for ids created here: their ack/progress frames must not touch the database. */
export function isThumbCommand(commandId: string): boolean {
	return pending.has(commandId);
}

/** Drop a board's previews when it disconnects: a stale picture is worse than none. */
export function forgetThumbs(deviceId: string) {
	frames.delete(deviceId);
	nextAt.delete(deviceId);
	for (const [id, p] of pending) {
		if (p.deviceId !== deviceId) continue;
		pending.delete(id);
		clearTimeout(p.timer);
		p.resolve(null);
	}
	inflight.delete(deviceId);
}

function remember(deviceId: string, frame: Frame) {
	frames.delete(deviceId);
	frames.set(deviceId, frame);
	if (frames.size > MAX_DEVICES) {
		const oldest = frames.keys().next().value;
		if (oldest) frames.delete(oldest);
	}
	const interval = Math.min(
		MAX_INTERVAL_MS,
		Math.max(MIN_INTERVAL_MS, Math.round((frame.body.length / BYTES_PER_SECOND) * 1000))
	);
	nextAt.set(deviceId, frame.at + interval);
}

function toFrame(data: Record<string, unknown> | null): Frame | null {
	if (!data) return null;
	const base64 =
		typeof data.imageBase64 === 'string'
			? data.imageBase64
			: typeof data.pngBase64 === 'string'
				? data.pngBase64
				: null;
	if (!base64) return null;
	const mime =
		typeof data.mimeType === 'string'
			? data.mimeType
			: typeof data.pngBase64 === 'string'
				? 'image/png'
				: 'image/jpeg';
	const body = Buffer.from(base64, 'base64');
	if (body.length === 0 || body.length > MAX_FRAME_BYTES) return null;
	// Copy out of the Buffer so the frame is a plain Uint8Array (a valid Response body).
	const bytes = new Uint8Array(body.length);
	bytes.set(body);
	return { body: bytes, mime, at: Date.now() };
}
