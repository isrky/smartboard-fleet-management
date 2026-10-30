// Emergency helper: run a shell command on a board through the web terminal (pty).
import { readFileSync } from 'node:fs';

const jar = readFileSync('/tmp/prod.cookies', 'utf8');
const token = jar.match(/__Secure-better-auth\.session_token\s+(\S+)/)?.[1];
if (!token) throw new Error('no session token');
const cookie = `__Secure-better-auth.session_token=${token}`;
const device = process.argv[2];
const cmd = process.argv[3];

const url = `https://tebesir.isrky.dev/devices/${device}?/terminal`;
const body = new FormData();
body.set('cols', '120');
body.set('rows', '40');
const res = await fetch(url, {
	method: 'POST',
	headers: {
		cookie,
		origin: 'https://tebesir.isrky.dev',
		accept: 'application/json',
		'x-sveltekit-action': 'true'
	},
	body
});
const text = await res.text();
const m = text.match(/"url":"([^"]+)"/);
if (!m) {
	console.log('terminal action failed:', text.slice(0, 400));
	process.exit(1);
}
const wsUrl = m[1].replace(/\\u0026/g, '&');
const ws = new WebSocket(wsUrl);
ws.binaryType = 'arraybuffer';
let out = '';
let opened = false;
const send = () => {
	if (!opened) return;
	const bytes = new TextEncoder().encode(cmd + '\n');
	const frame = new Uint8Array(bytes.length + 1);
	frame[0] = 0x00;
	frame.set(bytes, 1);
	ws.send(frame);
};
ws.onopen = () => {
	opened = true;
	setTimeout(send, 1500);
};
ws.onerror = (e) => console.log('ws error', e.message ?? e);
ws.onmessage = (ev) => {
	if (typeof ev.data === 'string') return;
	out += new TextDecoder().decode(new Uint8Array(ev.data));
};
setTimeout(() => {
	console.log(out);
	ws.close();
	process.exit(0);
}, 8000);
