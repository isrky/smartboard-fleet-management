// Development-only stand-in for the agent side of a gateway tunnel. It lets the native iOS and
// Android clients be exercised end-to-end on a Mac without a real board (no x11vnc needed).
//
// Start it, then point the experimental mobile API at it:
//   bun mobile/scripts/mock-tunnel.ts
//   MOBILE_DEV_TUNNEL=ws://127.0.0.1:8899 bun mobile/server/index.ts
//
// The API only uses that override when the environment variable is set; production tickets keep
// pointing at the real gateway. See README "Testing the native remote/terminal transports".
import { Buffer } from 'node:buffer';

const W = 1280;
const H = 720;
const PORT = Number(process.env.MOCK_TUNNEL_PORT ?? 8899);

type Socket = {
	mode: 'vnc' | 'pty' | 'unknown';
	stage: 'version' | 'security' | 'result' | 'clientinit' | 'ready';
	buffer: Buffer;
	frame: Uint8Array;
	/** Bytes per pixel the client asked for: 4 (0RGB) or 2 (big-endian 5-6-5). */
	depth: 2 | 4;
	pointer: { x: number; y: number };
	lastPointer: { x: number; y: number };
	lastSent: number;
	line: string;
	cols: number;
	rows: number;
	sized: boolean;
	ws?: WS;
};

type WS = {
	data: Socket;
	send: (data: string | Uint8Array) => void;
	close: (code?: number, reason?: string) => void;
};

const COLORS = [
	[0x74, 0xcc, 0xa9],
	[0x8b, 0xaf, 0xcf],
	[0xf2, 0xd7, 0x6c],
	[0xfa, 0xc0, 0x53],
	[0xfa, 0x70, 0x67],
	[0xc1, 0x8c, 0xcb]
];

const FONT: Record<string, string[]> = {
	A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
	B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
	C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
	D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
	E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
	F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
	I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
	K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
	L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
	M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
	N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
	O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
	P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
	R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
	S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
	T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
	V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
	'0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
	'1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
	'2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
	'7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
	'8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
	' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
	'-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
	'/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000']
};

function createSocket(): Socket {
	return {
		mode: 'unknown',
		stage: 'version',
		buffer: Buffer.alloc(0),
		frame: new Uint8Array(W * H * 4),
		depth: 4,
		pointer: { x: W / 2, y: H / 2 },
		lastPointer: { x: W / 2, y: H / 2 },
		lastSent: 0,
		line: '',
		cols: 80,
		rows: 24,
		sized: false
	};
}

function pixel(s: Socket, x: number, y: number, r: number, g: number, b: number) {
	if (x < 0 || y < 0 || x >= W || y >= H) return;
	const i = (y * W + x) * 4;
	s.frame[i] = 0;
	s.frame[i + 1] = r;
	s.frame[i + 2] = g;
	s.frame[i + 3] = b;
}

function rect(
	s: Socket,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number,
	g: number,
	b: number
) {
	for (let yy = y; yy < y + h; yy++) {
		for (let xx = x; xx < x + w; xx++) pixel(s, xx, yy, r, g, b);
	}
}

function text(
	s: Socket,
	value: string,
	x0: number,
	y0: number,
	scale: number,
	r: number,
	g: number,
	b: number
) {
	let x = x0;
	for (const char of value.toUpperCase()) {
		const glyph = FONT[char] ?? FONT[' '];
		for (let gy = 0; gy < 7; gy++) {
			const row = glyph[gy];
			for (let gx = 0; gx < 5; gx++) {
				if (row[gx] === '1') rect(s, x + gx * scale, y0 + gy * scale, scale, scale, r, g, b);
			}
		}
		x += 6 * scale;
	}
}

const BASE = new Uint8Array(W * H * 4);
{
	const base = { frame: BASE } as unknown as Socket;
	for (let y = 0; y < H; y++) {
		const shade = Math.round(18 + (y / H) * 14);
		for (let x = 0; x < W; x++) {
			const i = (y * W + x) * 4;
			BASE[i] = 0;
			BASE[i + 1] = shade;
			BASE[i + 2] = shade + 16;
			BASE[i + 3] = shade + 10;
		}
	}
	for (let x = 0; x < W; x += 80) rect(base, x, 0, 1, H, 42, 66, 58);
	for (let y = 0; y < H; y += 80) rect(base, 0, y, W, 1, 42, 66, 58);
	COLORS.forEach((color, index) => {
		rect(base, 80 + index * 190, 500, 140, 90, color[0], color[1], color[2]);
	});
	rect(base, 0, 0, W, 8, 0x74, 0xcc, 0xa9);
	text(base, 'TEBESIR NATIVE', 90, 120, 7, 233, 232, 223);
	text(base, 'VNC RFB 1280/720', 90, 210, 4, 116, 204, 169);
	text(base, 'POINTER MOCK', 90, 270, 3, 139, 175, 207);
}

function drawScene(s: Socket) {
	s.frame.set(BASE);

	// crosshair follows pointer events coming from the native client
	const { x, y } = s.pointer;
	for (let i = -18; i <= 18; i++) {
		pixel(s, x + i, y, 255, 255, 255);
		pixel(s, x, y + i, 255, 255, 255);
		pixel(s, x + i, y + 1, 12, 20, 18);
		pixel(s, x + 1, y + i, 12, 20, 18);
	}
	rect(s, x - 2, y - 2, 5, 5, 0xef, 0xcf, 0x59);
}

function serverInit() {
	const name = Buffer.from('Tebesir mock tunnel', 'utf8');
	const msg = Buffer.alloc(24 + name.length);
	msg.writeUInt16BE(W, 0);
	msg.writeUInt16BE(H, 2);
	// 32bpp, depth 24, big-endian, true colour, 255/255/255 maxima, R=16 G=8 B=0
	msg[4] = 32;
	msg[5] = 24;
	msg[6] = 1;
	msg[7] = 1;
	msg.writeUInt16BE(255, 8);
	msg.writeUInt16BE(255, 10);
	msg.writeUInt16BE(255, 12);
	msg[14] = 16;
	msg[15] = 8;
	msg[16] = 0;
	msg.writeUInt32BE(name.length, 20);
	name.copy(msg, 24);
	return msg;
}

function framebufferMessage(s: Socket, x: number, y: number, w: number, h: number) {
	const header = Buffer.alloc(16);
	header[0] = 0; // FramebufferUpdate
	header.writeUInt16BE(1, 2); // one rectangle
	header.writeUInt16BE(x, 4);
	header.writeUInt16BE(y, 6);
	header.writeUInt16BE(w, 8);
	header.writeUInt16BE(h, 10);
	header.writeInt32BE(0, 12); // Raw encoding
	const pixels = Buffer.alloc(w * h * s.depth);
	for (let row = 0; row < h; row++) {
		if (s.depth === 2) {
			for (let col = 0; col < w; col++) {
				const [, r, g, b] = s.frame.subarray(((y + row) * W + x + col) * 4);
				pixels.writeUInt16BE(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3), (row * w + col) * 2);
			}
			continue;
		}
		const src = ((y + row) * W + x) * 4;
		pixels.set(s.frame.subarray(src, src + w * 4), row * w * 4);
	}
	return Buffer.concat([header, pixels]);
}

function sendFull(ws: WS) {
	drawScene(ws.data);
	// x11vnc splits large updates into several rectangles too.
	const band = 72;
	for (let y = 0; y < H; y += band) {
		ws.send(framebufferMessage(ws.data, 0, y, W, Math.min(band, H - y)));
	}
	ws.data.lastSent = Date.now();
}

function sendPointerRegion(ws: WS) {
	const now = Date.now();
	if (now - ws.data.lastSent < 45) return;
	drawScene(ws.data);
	const size = 140;
	const minX = Math.max(0, Math.min(ws.data.pointer.x, ws.data.lastPointer.x) - size / 2);
	const minY = Math.max(0, Math.min(ws.data.pointer.y, ws.data.lastPointer.y) - size / 2);
	const maxX = Math.min(W, Math.max(ws.data.pointer.x, ws.data.lastPointer.x) + size / 2);
	const maxY = Math.min(H, Math.max(ws.data.pointer.y, ws.data.lastPointer.y) + size / 2);
	ws.send(
		framebufferMessage(
			ws.data,
			Math.floor(minX),
			Math.floor(minY),
			Math.ceil(maxX - minX),
			Math.ceil(maxY - minY)
		)
	);
	ws.data.lastPointer = { ...ws.data.pointer };
	ws.data.lastSent = Date.now();
}

function consume(s: Socket, n: number): Buffer | null {
	if (s.buffer.length < n) return null;
	const out = s.buffer.subarray(0, n);
	s.buffer = s.buffer.subarray(n);
	return out;
}

function pumpVnc(ws: WS) {
	const s = ws.data;
	for (;;) {
		if (s.stage === 'version') {
			const version = consume(s, 12);
			if (!version) return;
			ws.send(Buffer.from([1, 1]));
			s.stage = 'security';
			continue;
		}
		if (s.stage === 'security') {
			if (!consume(s, 1)) return;
			ws.send(Buffer.from([0, 0, 0, 0]));
			s.stage = 'clientinit';
			continue;
		}
		if (s.stage === 'clientinit') {
			if (!consume(s, 1)) return;
			ws.send(serverInit());
			s.stage = 'ready';
			continue;
		}
		const type = consume(s, 1);
		if (!type) return;
		switch (type[0]) {
			case 0: {
				const format = consume(s, 19);
				if (!format) return;
				s.depth = format[3] === 16 ? 2 : 4;
				break;
			}
			case 2: {
				const head = consume(s, 3);
				if (!head) return;
				const count = head.readUInt16BE(1);
				const encodings = consume(s, count * 4);
				if (!encodings) return;
				break;
			}
			case 3: {
				const req = consume(s, 9);
				if (!req) return;
				const incremental = req[0] === 1;
				if (!incremental) sendFull(ws);
				else sendPointerRegion(ws);
				break;
			}
			case 4: {
				if (!consume(s, 7)) return;
				break;
			}
			case 5: {
				const pointer = consume(s, 5);
				if (!pointer) return;
				const x = pointer.readUInt16BE(1);
				const y = pointer.readUInt16BE(3);
				s.pointer = { x, y };
				sendPointerRegion(ws);
				break;
			}
			case 6: {
				const head = consume(s, 7);
				if (!head) return;
				const len = head.readUInt32BE(3);
				if (!consume(s, len)) return;
				break;
			}
			default:
				// Unknown client message: drop the connection instead of desynchronising.
				ws.close(1002, 'protocol');
				return;
		}
	}
}

const PROMPT = '\x1b[1;32mroot@tahta\x1b[0m:\x1b[1;34m~\x1b[0m# ';
const banner =
	'\x1b[2J\x1b[H' +
	'\x1b[1;32mTebeşir native PTY\x1b[0m \x1b[2m(mock)\x1b[0m\r\n' +
	'\x1b[2mBu kabuk gerçek bir tahtaya bağlı değil; RFB/PTY aktarımını test eder.\x1b[0m\r\n' +
	'\x1b[2mKomutlar: \x1b[0mhelp, ls, whoami, uname -a, colors, top, clear, exit\r\n\r\n';

function ptyBanner() {
	return banner + PROMPT;
}

function ptyCommand(s: Socket, line: string): string {
	const cmd = line.trim();
	const [name, ...rest] = cmd.split(/\s+/);
	if (!name) return PROMPT;
	switch (name) {
		case 'help':
			return (
				'\x1b[1mKullanılabilir komutlar\x1b[0m\r\n' +
				'  help       bu listeyi göster\r\n' +
				'  ls         renkli dosya listesi\r\n' +
				'  whoami     kullanıcı\r\n' +
				'  uname -a   çekirdek bilgisi\r\n' +
				'  colors     SGR renk paleti\r\n' +
				'  top        alternatif ekran demosu\r\n' +
				'  clear      ekranı temizle\r\n' +
				'  exit       oturumu kapat\r\n\r\n' +
				PROMPT
			);
		case 'ls':
			return (
				'\x1b[1;34mbin\x1b[0m   \x1b[1;34mboot\x1b[0m  dev  \x1b[1;34metc\x1b[0m   home  lib  media\r\n' +
				'\x1b[1;34mmnt\x1b[0m   opt   proc root  run   sbin \x1b[1;36msrv\x1b[0m\r\n' +
				'sys   tmp   \x1b[1;32musr\x1b[0m  var   \x1b[1;33metaplan\x1b[0m\r\n' +
				PROMPT
			);
		case 'whoami':
			return '\x1b[1;32mroot\x1b[0m\r\n' + PROMPT;
		case 'uname':
			return 'Linux tahta 6.8.0-tebesir #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux\r\n' + PROMPT;
		case 'echo':
			return rest.join(' ') + '\r\n' + PROMPT;
		case 'colors':
			return (
				'\x1b[1mNormal:\x1b[0m \x1b[30m30\x1b[0m \x1b[31m31\x1b[0m \x1b[32m32\x1b[0m \x1b[33m33\x1b[0m ' +
				'\x1b[34m34\x1b[0m \x1b[35m35\x1b[0m \x1b[36m36\x1b[0m \x1b[37m37\x1b[0m\r\n' +
				'\x1b[1mParlak:\x1b[0m \x1b[90m90\x1b[0m \x1b[91m91\x1b[0m \x1b[92m92\x1b[0m \x1b[93m93\x1b[0m ' +
				'\x1b[94m94\x1b[0m \x1b[95m95\x1b[0m \x1b[96m96\x1b[0m \x1b[97m97\x1b[0m\r\n' +
				'\x1b[48;5;22m  256  \x1b[0m \x1b[48;2;25;96;78m true \x1b[0m ' +
				'\x1b[4maltı çizili\x1b[0m \x1b[7mters\x1b[0m \x1b[1;33mkalın sarı\x1b[0m\r\n' +
				PROMPT
			);
		case 'clear':
			return '\x1b[2J\x1b[H' + PROMPT;
		case 'top': {
			const rows = ['PID   USER   CPU%  MEM%  COMMAND'];
			for (let i = 1; i <= 9; i++) {
				rows.push(
					`${String(1000 + i * 7).padEnd(6)}root   ${String((i * 3) % 40).padStart(3)}   ${String(2 + i).padStart(3)}   worker-${i}`
				);
			}
			const screen =
				'\x1b[?1049h\x1b[2J\x1b[H' +
				'\x1b[1;32mtop\x1b[0m \x1b[2m- mock süreç görünümü\x1b[0m\r\n' +
				'\x1b[1;36m' +
				rows[0] +
				'\x1b[0m\r\n' +
				rows
					.slice(1)
					.map((row, index) => (index % 2 === 0 ? '\x1b[7m' + row + '\x1b[0m' : row))
					.join('\r\n') +
				'\r\n\x1b[2m3 saniye içinde kapanacak…\x1b[0m';
			s.ws?.send(screen);
			setTimeout(() => {
				// Alt ekranda yazılanları temizle, sonra birincil ekrana dön.
				s.ws?.send('\x1b[2J\x1b[H\x1b[?1049l' + PROMPT);
			}, 3000);
			return '';
		}
		case 'exit':
			setTimeout(() => s.ws?.close(1000, 'shell_exited'), 60);
			return '\x1b[1;31mOturum kapatılıyor…\x1b[0m\r\n';
		default:
			return `\x1b[1;31mbash: ${name}: komut bulunamadı\x1b[0m\r\n` + PROMPT;
	}
}

const server = Bun.serve<Socket>({
	hostname: '127.0.0.1',
	port: PORT,
	fetch(req, srv) {
		const url = new URL(req.url);
		const kind = url.searchParams.get('kind');
		if (
			!srv.upgrade(req, {
				data: {
					...createSocket(),
					mode: kind === 'pty' ? 'pty' : kind === 'vnc' ? 'vnc' : 'unknown'
				}
			})
		) {
			return new Response('websocket upgrade required', { status: 426 });
		}
		return undefined;
	},
	websocket: {
		open(ws) {
			ws.data.ws = ws as unknown as WS;
			if (ws.data.mode === 'vnc') {
				ws.send(Buffer.from('RFB 003.008\n', 'ascii'));
			} else if (ws.data.mode === 'pty') {
				ws.send(ptyBanner());
			}
		},
		message(ws, message) {
			const bytes =
				typeof message === 'string' ? Buffer.from(message, 'utf8') : Buffer.from(message);
			if (ws.data.mode === 'vnc') {
				ws.data.buffer = Buffer.concat([ws.data.buffer, bytes]);
				pumpVnc(ws as never);
				return;
			}
			if (ws.data.mode === 'pty') {
				if (bytes.length === 0) return;
				if (bytes[0] === 1) {
					if (bytes.length >= 5) {
						const cols = bytes.readUInt16BE(1);
						const rows = bytes.readUInt16BE(3);
						const changed = cols !== ws.data.cols || rows !== ws.data.rows;
						ws.data.cols = cols;
						ws.data.rows = rows;
						if (changed) {
							ws.send('\r\n\x1b[2m[boyut ' + cols + 'x' + rows + ']\x1b[0m\r\n' + PROMPT);
						}
						ws.data.sized = true;
					}
					return;
				}
				if (bytes[0] !== 0) return;
				const text = bytes.subarray(1).toString('utf8');
				for (const char of text) {
					if (char === '\r') {
						const line = ws.data.line;
						ws.data.line = '';
						ws.send('\r\n' + ptyCommand(ws.data, line));
					} else if (char === '\u007f') {
						if (ws.data.line.length > 0) {
							ws.data.line = ws.data.line.slice(0, -1);
							ws.send('\b \b');
						}
					} else if (char === '\u0003') {
						ws.data.line = '';
						ws.send('^C\r\n' + PROMPT);
					} else if (char === '\u000c') {
						ws.send('\x1b[2J\x1b[H' + PROMPT + ws.data.line);
					} else if (char === '\t' || char >= ' ') {
						ws.data.line += char;
						ws.send(char);
					}
				}
			}
		},
		close(ws) {
			void ws;
		}
	}
});

console.log('mock tunnel listening on ws://127.0.0.1:' + server.port);
