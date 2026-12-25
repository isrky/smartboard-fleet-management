// A small RFB (VNC) client for clients that cannot hold a WebSocket themselves, such as a watch. It
// moves the pointer, presses keys and keeps the parts of the screen it was asked for. Speaks through
// the gateway's tunnel, like the apps' own remote desktop.
import { deflateSync } from 'node:zlib';

export type Region = { x: number; y: number; w: number; h: number };

const ENCODING = { raw: 0, copy: 1, desktopSize: -223 };
/** The first picture of an area must arrive within this time. */
const FIRST_MS = 4000;
/** For later ones: a screen on which nothing changes sends nothing. */
const CHANGE_MS = 250;
/** While a button is held, jumps are split so programs see a drag and not a teleport. */
const DRAG_STEP = 24;
const TILE = 32;

type Step =
	| { at: 'version' | 'security' | 'result' | 'init' | 'message' }
	| { at: 'rects'; left: number }
	| { at: 'raw'; left: number; rect: Region; row: number };

export class RfbSession {
	state: 'opening' | 'ready' | 'ended' = 'opening';
	/** Why the board or the gateway ended it. */
	reason = '';
	width = 0;
	height = 0;
	x = 0;
	y = 0;
	private buttons = 0;
	private readonly ws: WebSocket;
	private input: Buffer = Buffer.alloc(0);
	private step: Step = { at: 'version' };
	private minor = 8;
	/** 5-6-5 pixels. */
	private pixels = new Uint16Array(0);
	/** Pixels still to come before a tile of the screen has been received once. */
	private left = new Uint16Array(0);
	private updates: (() => void)[] = [];
	private changes: (() => void)[] = [];

	constructor(url: string) {
		this.ws = new WebSocket(url);
		this.ws.binaryType = 'arraybuffer';
		this.ws.onmessage = (e) => {
			try {
				const data = typeof e.data === 'string' ? Buffer.from(e.data) : Buffer.from(e.data);
				this.input = this.input.length ? Buffer.concat([this.input, data]) : data;
				while (this.advance());
			} catch (err) {
				this.end(err instanceof Error ? err.message : 'protocol');
			}
		};
		this.ws.onerror = () => this.end('unreachable');
		this.ws.onclose = (e) => this.end(e.reason || 'closed');
	}

	close(reason = 'closed') {
		if (this.state === 'ready' && this.buttons) this.pointer(0);
		this.end(reason);
	}

	/** Resolves when the board answered, failed, or the time is over. */
	async settled(ms: number) {
		const until = Date.now() + ms;
		while (this.state === 'opening' && Date.now() < until)
			await wait(this.changes, until - Date.now());
	}

	// -----------------------------------------------------------------------
	// Pointer and keyboard

	move(dx: number, dy: number) {
		this.moveTo(this.x + dx, this.y + dy);
	}

	moveTo(x: number, y: number) {
		x = clamp(Math.round(x), 0, this.width - 1);
		y = clamp(Math.round(y), 0, this.height - 1);
		const fromX = this.x;
		const fromY = this.y;
		const steps = this.buttons
			? Math.max(1, Math.ceil(Math.max(Math.abs(x - fromX), Math.abs(y - fromY)) / DRAG_STEP))
			: 1;
		for (let i = 1; i <= steps; i++) {
			this.x = Math.round(fromX + ((x - fromX) * i) / steps);
			this.y = Math.round(fromY + ((y - fromY) * i) / steps);
			this.pointer(this.buttons);
		}
	}

	click(button: 1 | 2 | 3, count = 1) {
		const bit = 1 << (button - 1);
		for (let i = 0; i < count; i++) {
			this.pointer(this.buttons | bit);
			this.pointer(this.buttons & ~bit);
		}
		this.buttons &= ~bit;
	}

	hold(down: boolean) {
		this.buttons = down ? 1 : 0;
		this.pointer(this.buttons);
	}

	/** Wheel notches, positive = down. */
	scroll(notches: number) {
		const bit = notches > 0 ? 16 : 8;
		for (let i = 0; i < Math.abs(notches); i++) {
			this.pointer(this.buttons | bit);
			this.pointer(this.buttons);
		}
	}

	/** Presses the keys in order and releases them in reverse. */
	press(keysyms: number[]) {
		const key = (code: number, down: boolean) => {
			const m = Buffer.alloc(8);
			m[0] = 4;
			m[1] = down ? 1 : 0;
			m.writeUInt32BE(code, 4);
			this.send(m);
		};
		for (const k of keysyms) key(k, true);
		for (const k of [...keysyms].reverse()) key(k, false);
	}

	private pointer(mask: number) {
		const m = Buffer.alloc(6);
		m[0] = 5;
		m[1] = mask;
		m.writeUInt16BE(this.x, 2);
		m.writeUInt16BE(this.y, 4);
		this.send(m);
	}

	// -----------------------------------------------------------------------
	// Picture

	/** The screen around the pointer: `w`×`h` pixels, moved inside the screen's edges. */
	around(w: number, h: number): Region {
		w = clamp(w, 16, this.width);
		h = clamp(h, 16, this.height);
		return {
			x: clamp(Math.round(this.x - w / 2), 0, this.width - w),
			y: clamp(Math.round(this.y - h / 2), 0, this.height - h),
			w,
			h
		};
	}

	/** A PNG of the region, at most `out` pixels wide. */
	async png(r: Region, out: number): Promise<Buffer> {
		const fresh = this.missing(r);
		this.request(fresh ? this.whole(r) : r, !fresh);
		const until = Date.now() + (fresh ? FIRST_MS : CHANGE_MS);
		do await wait(this.updates, until - Date.now());
		while (this.state === 'ready' && fresh && this.missing(r) && Date.now() < until);
		// The board changed its resolution meanwhile.
		if (r.x + r.w > this.width || r.y + r.h > this.height)
			return this.png(this.around(r.w, r.h), out);
		return encodePng(this.pixels, this.width, r, Math.min(1, out / r.w));
	}

	private request(r: Region, incremental: boolean) {
		const m = Buffer.alloc(10);
		m[0] = 3;
		m[1] = incremental ? 1 : 0;
		m.writeUInt16BE(r.x, 2);
		m.writeUInt16BE(r.y, 4);
		m.writeUInt16BE(r.w, 6);
		m.writeUInt16BE(r.h, 8);
		this.send(m);
	}

	private get columns() {
		return Math.ceil(this.width / TILE);
	}

	private missing(r: Region): boolean {
		for (let y = Math.floor(r.y / TILE); y * TILE < r.y + r.h; y++)
			for (let x = Math.floor(r.x / TILE); x * TILE < r.x + r.w; x++)
				if (this.left[y * this.columns + x]) return true;
		return false;
	}

	/** The region with all tiles it touches: tiles are the unit that is received. */
	private whole(r: Region): Region {
		const x = Math.floor(r.x / TILE) * TILE;
		const y = Math.floor(r.y / TILE) * TILE;
		return {
			x,
			y,
			w: Math.min(Math.ceil((r.x + r.w) / TILE) * TILE, this.width) - x,
			h: Math.min(Math.ceil((r.y + r.h) / TILE) * TILE, this.height) - y
		};
	}

	/** Counts pixels, because the board cuts its rectangles wherever it likes. */
	private mark(r: Region) {
		for (let y = Math.floor(r.y / TILE); y * TILE < r.y + r.h; y++)
			for (let x = Math.floor(r.x / TILE); x * TILE < r.x + r.w; x++) {
				const w = Math.min((x + 1) * TILE, r.x + r.w) - Math.max(x * TILE, r.x);
				const h = Math.min((y + 1) * TILE, r.y + r.h) - Math.max(y * TILE, r.y);
				const at = y * this.columns + x;
				this.left[at] = Math.max(0, this.left[at] - w * h);
			}
	}

	// -----------------------------------------------------------------------
	// Protocol

	private send(data: Uint8Array) {
		if (this.ws.readyState === WebSocket.OPEN) this.ws.send(data as Uint8Array<ArrayBuffer>);
	}

	private end(reason: string) {
		if (this.state === 'ended') return;
		this.state = 'ended';
		this.reason = reason;
		this.ws.close();
		release(this.changes);
		release(this.updates);
	}

	private take(n: number): Buffer | null {
		if (this.input.length < n) return null;
		const out = this.input.subarray(0, n);
		this.input = this.input.subarray(n);
		return out;
	}

	/** Handles one step; false when more bytes are needed. Nothing is consumed in that case. */
	private advance(): boolean {
		if (this.state === 'ended') return false;
		const step = this.step;
		const { input } = this;
		switch (step.at) {
			case 'version': {
				const banner = this.take(12)?.toString('latin1');
				if (!banner) return false;
				if (!banner.startsWith('RFB ')) throw new Error('protocol');
				const minor = Number(banner.slice(8, 11));
				this.minor = minor >= 8 ? 8 : minor === 7 ? 7 : 3;
				this.send(Buffer.from(`RFB 003.00${this.minor}\n`));
				this.step = { at: 'security' };
				return true;
			}
			case 'security': {
				if (this.minor === 3) {
					const type = this.take(4)?.readUInt32BE(0);
					if (type === undefined) return false;
					if (type !== 1) throw new Error('refused');
					this.startClient();
					return true;
				}
				if (!input.length || input.length < 1 + input[0]) return false;
				const types = this.take(1 + input[0])!;
				if (!types.subarray(1).includes(1)) throw new Error('refused');
				this.send(Buffer.from([1]));
				if (this.minor === 8) this.step = { at: 'result' };
				else this.startClient();
				return true;
			}
			case 'result': {
				const result = this.take(4)?.readUInt32BE(0);
				if (result === undefined) return false;
				if (result !== 0) throw new Error('refused');
				this.startClient();
				return true;
			}
			case 'init': {
				if (input.length < 24) return false;
				const head = this.take(24 + input.readUInt32BE(20));
				if (!head) return false;
				this.resize(head.readUInt16BE(0), head.readUInt16BE(2));
				this.setup();
				this.step = { at: 'message' };
				this.state = 'ready';
				release(this.changes);
				return true;
			}
			case 'message':
				return this.message();
			case 'rects':
				if (step.left === 0) {
					this.step = { at: 'message' };
					release(this.updates);
					return true;
				}
				return this.rect(step.left);
			case 'raw': {
				const { rect } = step;
				const rows = Math.min(rect.h - step.row, Math.floor(input.length / (rect.w * 2)));
				if (rows === 0) return false;
				const data = this.take(rows * rect.w * 2)!;
				for (let row = 0, i = 0; row < rows; row++) {
					let at = (rect.y + step.row + row) * this.width + rect.x;
					for (let col = 0; col < rect.w; col++, i += 2)
						this.pixels[at++] = (data[i] << 8) | data[i + 1];
				}
				step.row += rows;
				if (step.row === rect.h) {
					this.mark(rect);
					this.step = { at: 'rects', left: step.left - 1 };
				}
				return true;
			}
		}
	}

	private startClient() {
		// Shared: never disconnect another viewer.
		this.send(Buffer.from([1]));
		this.step = { at: 'init' };
	}

	private setup() {
		// Big-endian 5-6-5.
		this.send(Buffer.from([0, 0, 0, 0, 16, 16, 1, 1, 0, 31, 0, 63, 0, 31, 11, 5, 0, 0, 0, 0]));
		const list = Object.values(ENCODING);
		const m = Buffer.alloc(4 + list.length * 4);
		m[0] = 2;
		m.writeUInt16BE(list.length, 2);
		list.forEach((e, i) => m.writeInt32BE(e, 4 + i * 4));
		this.send(m);
	}

	private message(): boolean {
		const { input } = this;
		if (!input.length) return false;
		switch (input[0]) {
			case 0: {
				const head = this.take(4);
				if (!head) return false;
				this.step = { at: 'rects', left: head.readUInt16BE(2) };
				return true;
			}
			case 1:
				return input.length >= 6 && this.take(6 + input.readUInt16BE(4) * 6) !== null;
			case 2:
				return this.take(1) !== null;
			case 3:
				return input.length >= 8 && this.take(8 + input.readUInt32BE(4)) !== null;
			default:
				throw new Error('protocol');
		}
	}

	private rect(left: number): boolean {
		const { input } = this;
		if (input.length < 12) return false;
		const encoding = input.readInt32BE(8);
		const head = this.take(encoding === ENCODING.copy ? 16 : 12);
		if (!head) return false;
		const r = {
			x: head.readUInt16BE(0),
			y: head.readUInt16BE(2),
			w: head.readUInt16BE(4),
			h: head.readUInt16BE(6)
		};
		this.step = { at: 'rects', left: left - 1 };
		if (encoding === ENCODING.desktopSize) {
			this.resize(r.w, r.h);
			return true;
		}
		if (r.x + r.w > this.width || r.y + r.h > this.height) throw new Error('protocol');
		if (encoding === ENCODING.raw) {
			if (r.w && r.h) this.step = { at: 'raw', left, rect: r, row: 0 };
			return true;
		}
		if (encoding !== ENCODING.copy) throw new Error('protocol');
		const from = { x: head.readUInt16BE(12), y: head.readUInt16BE(14) };
		if (from.x + r.w > this.width || from.y + r.h > this.height) throw new Error('protocol');
		// Bottom-up when moving down, so a row is read before it is overwritten.
		for (let i = 0; i < r.h; i++) {
			const row = r.y > from.y ? r.h - 1 - i : i;
			const start = (from.y + row) * this.width + from.x;
			this.pixels.copyWithin((r.y + row) * this.width + r.x, start, start + r.w);
		}
		return true;
	}

	private resize(w: number, h: number) {
		if (!w || !h) throw new Error('protocol');
		if (w === this.width && h === this.height) return;
		const first = this.width === 0;
		this.width = w;
		this.height = h;
		this.pixels = new Uint16Array(w * h);
		this.left = new Uint16Array(Math.ceil(w / TILE) * Math.ceil(h / TILE));
		for (let ty = 0, i = 0; ty * TILE < h; ty++)
			for (let tx = 0; tx * TILE < w; tx++, i++)
				this.left[i] = Math.min(TILE, w - tx * TILE) * Math.min(TILE, h - ty * TILE);
		// Where the real pointer is cannot be asked; the middle is a good place to look for it.
		this.x = first ? w >> 1 : Math.min(this.x, w - 1);
		this.y = first ? h >> 1 : Math.min(this.y, h - 1);
	}
}

function clamp(v: number, min: number, max: number) {
	return Math.min(Math.max(v, min), Math.max(min, max));
}

function release(waiting: (() => void)[]) {
	for (const done of waiting.splice(0)) done();
}

function wait(list: (() => void)[], ms: number): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(done, Math.max(0, ms));
		list.push(done);
	});
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n >>> 0;
});

function chunk(type: string, data: Uint8Array): Buffer {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, 'latin1');
	out.set(data, 8);
	let crc = 0xffffffff;
	for (let i = 4; i < 8 + data.length; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
	out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
	return out;
}

/** 24-bit PNG of a part of a 5-6-5 picture; smaller sizes average the pixels they cover. */
export function encodePng(pixels: Uint16Array, stride: number, r: Region, scale: number): Buffer {
	const w = Math.max(1, Math.round(r.w * scale));
	const h = Math.max(1, Math.round(r.h * scale));
	const line = 1 + w * 3;
	const raw = Buffer.alloc(line * h);
	for (let y = 0; y < h; y++) {
		const y0 = r.y + Math.floor((y * r.h) / h);
		const y1 = Math.max(y0 + 1, r.y + Math.floor(((y + 1) * r.h) / h));
		for (let x = 0; x < w; x++) {
			const x0 = r.x + Math.floor((x * r.w) / w);
			const x1 = Math.max(x0 + 1, r.x + Math.floor(((x + 1) * r.w) / w));
			let red = 0;
			let green = 0;
			let blue = 0;
			for (let sy = y0; sy < y1; sy++)
				for (let sx = x0; sx < x1; sx++) {
					const v = pixels[sy * stride + sx];
					red += v >> 11;
					green += (v >> 5) & 63;
					blue += v & 31;
				}
			const n = (y1 - y0) * (x1 - x0);
			const at = y * line + 1 + x * 3;
			raw[at] = (red * 255) / (31 * n);
			raw[at + 1] = (green * 255) / (63 * n);
			raw[at + 2] = (blue * 255) / (31 * n);
		}
	}
	// "Up" filter: screens repeat themselves from line to line.
	for (let y = h - 1; y > 0; y--) {
		raw[y * line] = 2;
		for (let i = 1; i < line; i++) raw[y * line + i] -= raw[(y - 1) * line + i];
	}
	const head = Buffer.alloc(13);
	head.writeUInt32BE(w, 0);
	head.writeUInt32BE(h, 4);
	head.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', head),
		chunk('IDAT', deflateSync(raw, { level: 5 })),
		chunk('IEND', new Uint8Array())
	]);
}
