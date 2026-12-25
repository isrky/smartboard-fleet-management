// A mouse for clients without a connection of their own to the board. watchOS allows no WebSockets, so
// this process holds the remote desktop session and the client sends movements as plain requests.
import { RfbSession } from './rfb';
import { createTunnel } from './devices';
import { env } from './env';
import { asInput, CORS, fail, type Input } from './http';
import { pointerEnd } from './messages';
import { route, type Ctx, type Route } from './router';

type Pointer = { rfb: RfbSession; owner: string; usedAt: number };

/** The client went away without saying so, e.g. an arm that was lowered. */
const IDLE_MS = 45_000;
const MAX_OPEN = 40;
/** How long opening waits before it answers "opening"; the client then asks again. */
const OPEN_WAIT_MS = 6000;
/** Enough detail for a small screen, at less than half the traffic of a full-HD one. */
const SCALE = '1280x720';

const pointers = new Map<string, Pointer>();

setInterval(() => {
	const now = Date.now();
	for (const [id, p] of pointers) {
		// An ended one stays until then, so its client can still read why.
		if (now - p.usedAt <= IDLE_MS) continue;
		p.rfb.close('idle');
		pointers.delete(id);
	}
}, 10_000).unref();

export function closePointers() {
	for (const p of pointers.values()) p.rfb.close();
	pointers.clear();
}

function status(id: string, { rfb }: Pointer) {
	return {
		id,
		state: rfb.state,
		x: rfb.x,
		y: rfb.y,
		width: rfb.width,
		height: rfb.height,
		error: rfb.state === 'ended' ? pointerEnd(rfb.reason) : null
	};
}

/** Another session's pointer does not exist for the caller. */
function find({ scope, p }: Ctx): Pointer {
	const found = pointers.get(p.id);
	if (!found || found.owner !== scope.sessionId) return fail(404, 'pointer.gone');
	found.usedAt = Date.now();
	return found;
}

async function open(c: Ctx) {
	const owner = c.scope.sessionId;
	if (pointers.size >= MAX_OPEN) fail(503, 'pointer.busy');
	const { sessionId, path } = await createTunnel(c, 'vnc', {
		viewOnly: false,
		// No `depth`: the agent passes it to x11vnc as an option that x11vnc does not know, so it exits. The
		// 16-bit pixels are asked for over RFB instead.
		scale: SCALE
	});
	// One board at a time; a refused request above leaves the current one alone.
	for (const [id, p] of pointers) {
		if (p.owner !== owner) continue;
		p.rfb.close('replaced');
		pointers.delete(id);
	}
	const pointer: Pointer = {
		rfb: new RfbSession(`${env.devTunnel ?? env.internalGateway}${path}`),
		owner,
		usedAt: Date.now()
	};
	pointers.set(sessionId, pointer);
	await pointer.rfb.settled(OPEN_WAIT_MS);
	return status(sessionId, pointer);
}

const KEYS: Record<string, number> = {
	enter: 0xff0d,
	backspace: 0xff08,
	tab: 0xff09,
	escape: 0xff1b,
	home: 0xff50,
	left: 0xff51,
	up: 0xff52,
	right: 0xff53,
	down: 0xff54,
	pageup: 0xff55,
	pagedown: 0xff56,
	end: 0xff57,
	delete: 0xffff,
	space: 0x20,
	f4: 0xffc1,
	f5: 0xffc2,
	f11: 0xffc8,
	shift: 0xffe1,
	ctrl: 0xffe3,
	alt: 0xffe9,
	super: 0xffeb
};

/** `f5`, `shift+f5`, `alt+tab`, `b`; null when a part is unknown. */
export function keysymsOf(combo: string): number[] | null {
	const codes = combo
		.toLowerCase()
		.split('+')
		.map((k) => KEYS[k] ?? (/^[a-z0-9.]$/.test(k) ? k.charCodeAt(0) : undefined));
	return codes.length <= 4 && codes.every((c) => c !== undefined) ? (codes as number[]) : null;
}

export function keysymOfChar(char: string): number | null {
	const code = char.codePointAt(0)!;
	if (char === '\n') return KEYS.enter;
	if (code < 0x20) return null;
	// Latin-1 has its own keysyms; everything else (ş, ğ, ı, €…) uses the Unicode range.
	return code < 0x7f || (code >= 0xa0 && code <= 0xff) ? code : 0x01000000 | code;
}

const number = (value: unknown, max: number) =>
	typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, -max), max) : 0;

function apply(rfb: RfbSession, e: Input) {
	switch (e.t) {
		case 'move':
			return rfb.move(number(e.x, 4000), number(e.y, 4000));
		case 'to':
			return rfb.moveTo(number(e.x, 20_000), number(e.y, 20_000));
		case 'click': {
			const count = Math.max(1, Math.round(number(e.count, 3)));
			return rfb.click(e.button === 'right' ? 3 : e.button === 'middle' ? 2 : 1, count);
		}
		case 'hold':
			return rfb.hold(true);
		case 'release':
			return rfb.hold(false);
		case 'scroll':
			return rfb.scroll(Math.round(number(e.y, 20)));
		case 'key': {
			const keys = typeof e.key === 'string' ? keysymsOf(e.key) : null;
			if (keys) rfb.press(keys);
			return;
		}
		case 'text':
			if (typeof e.text !== 'string') return;
			for (const char of e.text.slice(0, 500)) {
				const key = keysymOfChar(char);
				if (key) rfb.press([key]);
			}
	}
}

/** Carries out `events` in order. Without any it only keeps the connection and reports the state. */
async function send(c: Ctx) {
	const pointer = find(c);
	if (pointer.rfb.state === 'opening') await pointer.rfb.settled(OPEN_WAIT_MS);
	if (pointer.rfb.state === 'ready' && Array.isArray(c.input.events))
		for (const e of c.input.events.slice(0, 100)) apply(pointer.rfb, asInput(e));
	return status(c.p.id, pointer);
}

/** The screen around the pointer: `w`×`h` screen pixels, drawn at most `out` pixels wide. */
async function view(c: Ctx) {
	const { rfb } = find(c);
	if (rfb.state !== 'ready') fail(409, 'pointer.gone');
	const size = (name: string, fallback: number) => {
		const value = Math.round(Number(c.url.searchParams.get(name)));
		return value >= 16 && value <= 8000 ? value : fallback;
	};
	const region = rfb.around(size('w', 400), size('h', 300));
	const body = await rfb.png(region, Math.min(size('out', 400), 800));
	return new Response(body as Uint8Array<ArrayBuffer>, {
		headers: {
			'content-type': 'image/png',
			'cache-control': 'no-store',
			// Where the picture is on the screen, and the pointer.
			'x-region': [region.x, region.y, region.w, region.h].join(','),
			'x-pointer': [rfb.x, rfb.y].join(','),
			...CORS
		}
	});
}

function close(c: Ctx) {
	const pointer = pointers.get(c.p.id);
	if (pointer?.owner === c.scope.sessionId) {
		pointer.rfb.close();
		pointers.delete(c.p.id);
	}
	return { ok: true };
}

export const pointerRoutes: Route[] = [
	route('POST', '/api/v1/devices/:id/pointer', 'remote', open),
	route('POST', '/api/v1/pointer/:id', 'remote', send),
	route('GET', '/api/v1/pointer/:id/view', 'remote', view),
	route('DELETE', '/api/v1/pointer/:id', 'remote', close)
];
