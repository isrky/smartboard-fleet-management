import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	commandArgs,
	decode,
	decodeTunnelFrame,
	encode,
	encodePtyInput,
	encodePtyResize,
	encodeTunnelFrame,
	payloads,
	ProtocolError
} from './index';

const dir = join(import.meta.dirname, '../../../protocol/fixtures');
const fixtures = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('protocol fixtures', () => {
	it('covers every message type', () => {
		const types = fixtures.map((f) => f.replace(/\.json$/, '')).sort();
		expect(types).toEqual(Object.keys(payloads).sort());
	});

	it.each(fixtures)('%s decodes', (file) => {
		const raw = readFileSync(join(dir, file), 'utf8');
		const msg = decode(raw);
		expect(msg.type).toBe(file.replace(/\.json$/, ''));
	});

	it('cmd fixture carries valid args for its kind', () => {
		const msg = decode(readFileSync(join(dir, 'cmd.json'), 'utf8'));
		if (msg.type !== 'cmd') throw new Error('unreachable');
		const p = msg.payload as { kind: keyof typeof commandArgs; args: unknown };
		expect(() => commandArgs[p.kind].parse(p.args)).not.toThrow();
	});
});

describe('decode', () => {
	it('rejects unknown types and bad payloads', () => {
		expect(() => decode('{')).toThrow(ProtocolError);
		expect(() =>
			decode(JSON.stringify({ v: 1, type: 'nope', id: 'x', ts: 1, payload: {} }))
		).toThrow(/unknown message type/);
		expect(() =>
			decode(JSON.stringify({ v: 1, type: 'heartbeat', id: 'x', ts: 1, payload: {} }))
		).toThrow(/invalid heartbeat/);
	});

	it('round-trips encode', () => {
		const msg = decode(encode('heartbeat', { uptimeSec: 5 }));
		expect(msg.payload).toEqual({ uptimeSec: 5 });
	});
});

describe('command args', () => {
	it('rejects shell-ish package names', () => {
		expect(() => commandArgs.apt_install.parse({ packages: ['vim; rm -rf /'] })).toThrow();
		expect(() => commandArgs.apt_install.parse({ packages: ['firefox-esr'] })).not.toThrow();
	});

	it('validates pushed files and videos', () => {
		const base = {
			url: 'https://tebesir.isrky.dev/api/agent/files/6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7/a.pdf',
			sha256: 'a'.repeat(64),
			signature: 'c2ln',
			fileName: 'a.pdf',
			sizeBytes: 1024
		};
		expect(commandArgs.push_file.parse({ ...base, open: true })).toMatchObject({ open: true });
		expect(commandArgs.play_video.parse({ ...base, volume: 40 })).toMatchObject({ volume: 40 });
		expect(() => commandArgs.push_file.parse({ ...base, sha256: 'nope' })).toThrow();
		expect(() => commandArgs.play_video.parse({ ...base, volume: 101 })).toThrow();
		const link = { url: 'https://ornek.okul/ders.mp4', loop: true, volume: 50 };
		expect(commandArgs.play_video_url.parse(link)).toMatchObject({ loop: true, volume: 50 });
		expect(() => commandArgs.play_video_url.parse({ ...link, url: 'ftp://x/y.mp4' })).toThrow();
		expect(() => commandArgs.play_video_url.parse({ ...link, volume: 101 })).toThrow();
	});
});

describe('tunnel frames', () => {
	it('round-trips', () => {
		const id = '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7';
		const frame = encodeTunnelFrame(id, new Uint8Array([1, 2, 3]));
		const out = decodeTunnelFrame(frame);
		expect(out.sessionId).toBe(id);
		expect([...out.data]).toEqual([1, 2, 3]);
	});
});

describe('pty payloads', () => {
	it('matches the agent byte layout', () => {
		expect([...encodePtyResize(120, 32)]).toEqual([1, 0, 120, 0, 32]);
		expect([...encodePtyInput(new Uint8Array([0x6c, 0x73]))]).toEqual([0, 0x6c, 0x73]);
	});

	it('tunnel.open accepts vnc and pty only', () => {
		const open = (payload: object) =>
			decode(JSON.stringify({ v: 1, type: 'tunnel.open', id: 'x', ts: 1, payload }));
		const sessionId = '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7';
		expect(() => open({ sessionId, kind: 'vnc', viewOnly: true })).not.toThrow();
		expect(() => open({ sessionId, kind: 'vnc', viewOnly: true, depth: 16 })).not.toThrow();
		expect(() => open({ sessionId, kind: 'vnc', viewOnly: true, depth: 12 })).toThrow(
			ProtocolError
		);
		expect(() => open({ sessionId, kind: 'ssh', viewOnly: false })).toThrow(ProtocolError);
		expect(() => open({ sessionId, kind: 'pty', viewOnly: false, cols: 5000, rows: 40 })).toThrow(
			ProtocolError
		);
	});
});
