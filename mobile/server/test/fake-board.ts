// The far end of a gateway tunnel: a tiny VNC server that records what it is told to do.
export const board = {
	width: 1280,
	height: 720,
	/** Pointer events as `mask:x,y`, keys as `+code` / `-code`. */
	log: [] as string[],
	open: 0,
	/** Raw rectangles sent, in pixels. */
	sent: 0,
	/** Set to refuse the next connection with this close reason. */
	refuse: ''
};

/** 5-6-5 colour of a pixel. */
export const pixelAt = (x: number, y: number) =>
	((x >> 6) << 11) | (((y >> 5) & 63) << 5) | ((x ^ y) & 31);

type Data = { buffer: Buffer; stage: number; depth: boolean };

/** Whether the tunnel's ticket asks for a colour depth. */
function wantsDepth(url: string): boolean {
	const body = new URL(url).searchParams.get('ticket')?.split('.')[0] ?? '';
	return 'depth' in JSON.parse(Buffer.from(body, 'base64url').toString() || '{}');
}

const server = Bun.serve<Data>({
	port: 0,
	hostname: '127.0.0.1',
	fetch: (req, srv) =>
		srv.upgrade(req, { data: { buffer: Buffer.alloc(0), stage: 0, depth: wantsDepth(req.url) } })
			? undefined
			: new Response(null, { status: 426 }),
	websocket: {
		open(ws) {
			if (board.refuse) {
				ws.close(4500, board.refuse);
				board.refuse = '';
				return;
			}
			// As on real boards: x11vnc has no such option and exits before it accepts a connection.
			if (ws.data.depth) return ws.close(4500, 'vnc_unavailable');
			board.open++;
			ws.send(Buffer.from('RFB 003.008\n'));
		},
		close(ws) {
			if (ws.data.stage) board.open--;
		},
		message(ws, message) {
			const d = ws.data;
			d.buffer = Buffer.concat([d.buffer, Buffer.from(message as Buffer)]);
			const take = (n: number) => {
				if (d.buffer.length < n) return null;
				const out = d.buffer.subarray(0, n);
				d.buffer = d.buffer.subarray(n);
				return out;
			};
			for (;;) {
				if (d.stage === 0) {
					if (!take(12)) return;
					ws.send(Buffer.from([2, 2, 1]));
				} else if (d.stage === 1) {
					if (!take(1)) return;
					ws.send(Buffer.from([0, 0, 0, 0]));
				} else if (d.stage === 2) {
					if (!take(1)) return;
					const init = Buffer.alloc(26);
					init.writeUInt16BE(board.width, 0);
					init.writeUInt16BE(board.height, 2);
					init.writeUInt32BE(2, 20);
					// In two parts, as a network may deliver it.
					ws.send(init.subarray(0, 10));
					ws.send(init.subarray(10));
				} else {
					const type = d.buffer[0];
					const need = [20, 0, 4, 10, 8, 6][type];
					if (!need || d.buffer.length < need) return;
					if (type === 2) take(4 + d.buffer.readUInt16BE(2) * 4);
					else {
						const m = take(need)!;
						if (type === 5) board.log.push(`${m[1]}:${m.readUInt16BE(2)},${m.readUInt16BE(4)}`);
						if (type === 4) board.log.push(`${m[1] ? '+' : '-'}${m.readUInt32BE(4).toString(16)}`);
						// Nothing ever changes here, so only full requests are answered.
						if (type === 3 && m[1] === 0) frame(ws, m);
					}
					continue;
				}
				d.stage++;
			}
		}
	}
});

/** Cuts the area into bands of 25 lines, each an update of its own, in odd network packets. */
function frame(ws: Bun.ServerWebSocket<Data>, m: Buffer) {
	const [x, top, w, height] = [2, 4, 6, 8].map((i) => m.readUInt16BE(i));
	for (let y = top; y < top + height; y += 25) {
		const h = Math.min(25, top + height - y);
		const out = Buffer.alloc(16 + w * h * 2);
		out.writeUInt16BE(1, 2);
		[x, y, w, h].forEach((v, i) => out.writeUInt16BE(v, 4 + i * 2));
		for (let row = 0; row < h; row++)
			for (let col = 0; col < w; col++)
				out.writeUInt16BE(pixelAt(x + col, y + row), 16 + (row * w + col) * 2);
		board.sent += w * h;
		for (let i = 0; i < out.length; i += 10_007) ws.send(out.subarray(i, i + 10_007));
	}
}

export const boardUrl = `ws://127.0.0.1:${server.port}`;
