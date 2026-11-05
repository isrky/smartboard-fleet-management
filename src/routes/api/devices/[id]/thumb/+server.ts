// Live screen preview for one board, proxied to the gateway's in-memory frame cache.
//
// Tiles ask for this once a second; the gateway throttles captures per board, so most requests
// are answered from memory. A 204 means "nothing yet" and the tile keeps its current picture.
import { env } from '$env/dynamic/private';
import { loadScopedDevice } from '$lib/server/devices/fleet';
import { authorize, can } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

/** Screens are as sensitive as a screenshot command, so viewing one needs command rights. */
export const GET: RequestHandler = async ({ locals, params, url, request }) => {
	const scope = authorize(locals, 'view');
	const d = await loadScopedDevice(scope, params.id);
	if (!can(scope, 'command', d.schoolId) || d.revokedAt) {
		return new Response(null, { status: 403, headers: { 'cache-control': 'no-store' } });
	}
	// On Wayland the only fallback grabber is gnome-screenshot, whose flash is visible on the
	// board. Automatic previews therefore need an explicitly silent capture path.
	if (d.displayServer === 'wayland' && !d.capabilities.includes('screenshot_silent')) {
		return empty();
	}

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
