// Live screen preview for one board, proxied to the gateway's in-memory frame cache.
//
// Tiles ask for this once a second; the gateway throttles captures per board, so most requests
// are answered from memory. A 204 means "nothing yet" and the tile keeps its current picture.
import { and, eq, inArray } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from '$lib/server/db';
import { devicePackage } from '$lib/server/db/schema';
import { loadScopedDevice } from '$lib/server/devices/fleet';
import { authorize, can } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

/** Per-device answer to "can this board capture without flashing?" (inventory changes slowly). */
const silentCache = new Map<string, { at: number; silent: boolean }>();
const SILENT_TTL_MS = 10 * 60_000;

async function canCaptureSilently(d: {
	id: string;
	agentVersion: string | null;
	displayServer: string | null;
	capabilities: string[];
}): Promise<boolean> {
	if (d.capabilities.includes('screenshot_silent')) return true;
	// 0.2.3+ refuses to use the flashing gnome-screenshot fallback for previews, so asking it
	// for a frame is always safe — even before the tool inventory catches up.
	if (atLeast(d.agentVersion, 0, 2, 3)) return true;
	const cached = silentCache.get(d.id);
	if (cached && Date.now() - cached.at < SILENT_TTL_MS) return cached.silent;
	// ffmpeg/scrot/imagemagick grab X11 without any on-screen effect; grim does the same on
	// Wayland. gnome-screenshot (the fallback) flashes, so it does not count.
	const names =
		d.displayServer === 'wayland'
			? ['grim']
			: ['ffmpeg', 'scrot', 'imagemagick', 'imagemagick-6.q16', 'imagemagick-7.q16'];
	const [row] = await db
		.select({ name: devicePackage.name })
		.from(devicePackage)
		.where(and(eq(devicePackage.deviceId, d.id), inArray(devicePackage.name, names)))
		.limit(1);
	const silent = !!row;
	silentCache.set(d.id, { at: Date.now(), silent });
	return silent;
}

/** Screens are as sensitive as a screenshot command, so viewing one needs command rights. */
export const GET: RequestHandler = async ({ locals, params, url, request }) => {
	const scope = authorize(locals, 'view');
	const d = await loadScopedDevice(scope, params.id);
	if (!can(scope, 'command', d.schoolId) || d.revokedAt) {
		return new Response(null, { status: 403, headers: { 'cache-control': 'no-store' } });
	}
	// Automatic previews only run where a silent grabber exists. Otherwise the fallback is
	// gnome-screenshot, whose flash is visible on the board.
	if (!(await canCaptureSilently(d))) return empty();

	const base = (env.GATEWAY_INTERNAL_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
	const token = env.GATEWAY_INTERNAL_TOKEN || env.BETTER_AUTH_SECRET || '';
	const width = clamp(url.searchParams.get('w'), 480, 160, 1920);
	const quality = clamp(url.searchParams.get('q'), 60, 30, 90);
	const maxAge = clamp(url.searchParams.get('maxAge'), 1000, 0, 120_000);

	const target = `${base}/internal/thumb?device=${d.id}&w=${width}&q=${quality}&maxAge=${maxAge}`;
	let upstream: Response;
	try {
		upstream = await fetch(target, {
			headers: { authorization: `Bearer ${token}` },
			signal: AbortSignal.timeout(10_000)
		});
	} catch {
		return empty();
	}
	if (upstream.status !== 200) return empty();

	const etag = upstream.headers.get('etag');
	const headers: Record<string, string> = {
		'cache-control': 'private, no-cache',
		'x-captured-at': upstream.headers.get('x-captured-at') ?? ''
	};
	if (etag) headers.etag = etag;
	// The image tag revalidates every tick; a 304 keeps the pixel data off the wire.
	if (etag && request.headers.get('if-none-match') === etag) {
		return new Response(null, { status: 304, headers });
	}
	headers['content-type'] = upstream.headers.get('content-type') ?? 'image/jpeg';
	return new Response(await upstream.arrayBuffer(), { headers });
};

function empty() {
	return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

function clamp(raw: string | null, fallback: number, lo: number, hi: number) {
	if (raw === null || raw === '') return fallback;
	const n = Number(raw);
	const v = Number.isFinite(n) ? n : fallback;
	return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** Compare the leading semver of an agent version such as "0.2.3-ci.4.gabc". */
function atLeast(version: string | null, major: number, minor: number, patch: number) {
	const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
	if (!m) return false;
	const v = [Number(m[1]), Number(m[2]), Number(m[3])];
	const want = [major, minor, patch];
	for (let i = 0; i < 3; i++) {
		if (v[i] !== want[i]) return v[i] > want[i];
	}
	return true;
}
