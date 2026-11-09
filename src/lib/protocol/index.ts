/**
 * Agent <-> gateway wire protocol, version 1.
 *
 * Shared by the SvelteKit app and the Bun gateway. Must stay free of `$env` / `$app`
 * imports. The Go agent mirrors these shapes by hand in `agent/internal/proto`; both
 * sides validate the golden fixtures in `protocol/fixtures/` to stay in sync.
 * See `protocol/PROTOCOL.md` for the human-readable spec.
 */
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

/** String the agent signs during the WebSocket challenge–response handshake. */
export function authMessage(nonce: string, deviceId: string): string {
	return `etap-agent-auth:v1:${nonce}:${deviceId}`;
}

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

export const powerSchedule = z.object({
	enabled: z.boolean(),
	timezone: z.string(),
	/** One entry per weekday (0 = Sunday). Times are local "HH:MM"; null = no action. */
	days: z.array(
		z.object({
			weekday: z.number().int().min(0).max(6),
			on: z
				.string()
				.regex(/^\d{2}:\d{2}$/)
				.nullable(),
			off: z
				.string()
				.regex(/^\d{2}:\d{2}$/)
				.nullable()
		})
	),
	/** ISO dates (YYYY-MM-DD) on which the board should stay off. */
	holidays: z.array(z.string())
});
export type PowerSchedule = z.infer<typeof powerSchedule>;

export const agentConfig = z.object({
	heartbeatSec: z.number().int().positive(),
	telemetrySec: z.number().int().positive(),
	inventorySec: z.number().int().positive(),
	/** Base64 raw Ed25519 public key used to verify run_script / agent_update payloads. */
	signingPublicKey: z.string(),
	powerSchedule: powerSchedule.nullable(),
	/** Show a consent prompt to the logged-in teacher before remote desktop starts. */
	remoteConsentRequired: z.boolean()
});
export type AgentConfig = z.infer<typeof agentConfig>;

// ---------------------------------------------------------------------------
// Command catalog (closed set — the UI can never send raw shell)
// ---------------------------------------------------------------------------

const packageName = z.string().regex(/^[a-z0-9][a-z0-9+.-]*$/);
const packages = z.array(packageName).min(1);

export const commandArgs = {
	reboot: z.object({ delaySec: z.number().int().min(0).default(0) }),
	shutdown: z.object({ delaySec: z.number().int().min(0).default(0) }),
	lock_screen: z.object({}),
	unlock_screen: z.object({}),
	/** Disables every touch device (the panel and any USB touch overlay) on the board. */
	touch_lock: z.object({}),
	touch_unlock: z.object({}),
	message: z.object({
		title: z.string().max(120),
		body: z.string().max(2000),
		style: z.enum(['toast', 'fullscreen']),
		durationSec: z.number().int().min(1).max(3600)
	}),
	screenshot: z.object({
		/**
		 * Ask for a downscaled JPEG instead of the full PNG. Live tiles use this: a 1080p PNG is
		 * several hundred KB, so a 1 fps preview would swamp the school's uplink.
		 */
		thumb: z
			.object({
				width: z.number().int().min(160).max(1920).default(640),
				quality: z.number().int().min(30).max(90).default(60)
			})
			.optional()
	}),
	set_volume: z.object({ pct: z.number().int().min(0).max(100) }),
	set_brightness: z.object({ pct: z.number().int().min(0).max(100) }),
	apt_install: z.object({ packages }),
	apt_remove: z.object({ packages }),
	/** Empty/omitted `packages` = full upgrade. Always runs `apt-get update` first. */
	apt_upgrade: z.object({ packages: z.array(packageName).default([]) }),
	run_script: z.object({
		scriptId: z.string(),
		version: z.number().int(),
		interpreter: z.enum(['bash', 'python3']),
		body: z.string(),
		/** Hex SHA-256 of `body`. */
		sha256: z.string().regex(/^[0-9a-f]{64}$/),
		/** Base64 Ed25519 signature over the ASCII `sha256` hex string. */
		signature: z.string(),
		timeoutSec: z.number().int().min(1).max(3600).default(300)
	}),
	collect_logs: z.object({ sinceHours: z.number().int().min(1).max(168).default(24) }),
	/** Save the file on the board's desktop; `open` also launches it with the default app. */
	push_file: z.object({
		url: z.string().url(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/),
		/** Base64 Ed25519 signature over the ASCII `sha256` hex string. */
		signature: z.string(),
		fileName: z.string().min(1).max(180),
		sizeBytes: z
			.number()
			.int()
			.min(1)
			.max(95 * 1024 * 1024),
		open: z.boolean().default(false)
	}),
	/** Download a video and play it full screen in the active session. */
	play_video: z.object({
		url: z.string().url(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/),
		signature: z.string(),
		fileName: z.string().min(1).max(180),
		sizeBytes: z
			.number()
			.int()
			.min(1)
			.max(95 * 1024 * 1024),
		loop: z.boolean().default(false),
		volume: z.number().int().min(0).max(100).default(80)
	}),
	/** Stream a video straight from a link (mp4/m3u8…) or open it in the browser. */
	play_video_url: z.object({
		url: z
			.string()
			.url()
			.refine((u) => /^https?:\/\//i.test(u), 'only http(s) URLs are allowed'),
		loop: z.boolean().default(false),
		volume: z.number().int().min(0).max(100).default(80)
	}),
	wake_neighbor: z.object({ macs: z.array(z.string()).min(1) }),
	agent_update: z.object({
		version: z.string(),
		url: z.string().url(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/),
		signature: z.string()
	}),
	set_power_schedule: z.object({ schedule: powerSchedule.nullable() })
} as const;

export type CommandKind = keyof typeof commandArgs;
export const commandKinds = Object.keys(commandArgs) as CommandKind[];
export type CommandArgs<K extends CommandKind> = z.infer<(typeof commandArgs)[K]>;

export function parseCommandArgs<K extends CommandKind>(kind: K, args: unknown): CommandArgs<K> {
	return commandArgs[kind].parse(args) as CommandArgs<K>;
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

const netIface = z.object({ iface: z.string(), ip: z.string().nullable(), mac: z.string() });

/** Fields other than `registered`, `mac` and `checkedAt` are empty strings when not registered. */
export const etaRegistration = z.object({
	registered: z.boolean(),
	/** MEB kurum kodu; matches `school.code`. */
	schoolCode: z.string(),
	schoolName: z.string(),
	cityName: z.string(),
	townName: z.string(),
	/** Classroom, free text typed at registration. */
	unitName: z.string(),
	boardId: z.string(),
	/** The wired MAC the registry is keyed by. */
	mac: z.string(),
	checkedAt: z.number()
});
export type EtaRegistration = z.infer<typeof etaRegistration>;

export const payloads = {
	// gateway -> agent
	challenge: z.object({ nonce: z.string() }),
	welcome: z.object({ serverTime: z.number(), config: agentConfig }),
	cmd: z.object({
		commandId: z.string(),
		kind: z.enum(commandKinds as [CommandKind, ...CommandKind[]]),
		args: z.record(z.string(), z.unknown()),
		/** Epoch ms after which the agent must reject the command. */
		deadline: z.number()
	}),
	'cmd.cancel': z.object({ commandId: z.string() }),
	'config.update': z.object({ config: agentConfig }),
	'tunnel.open': z.object({
		sessionId: z.string().uuid(),
		/** `vnc`: remote desktop (RFB bytes). `pty`: root shell (see PROTOCOL.md for the in-band framing). */
		kind: z.enum(['vnc', 'pty']),
		viewOnly: z.boolean(),
		/** Initial terminal size, `pty` only. */
		cols: z.number().int().min(1).max(1000).optional(),
		rows: z.number().int().min(1).max(1000).optional(),
		/** Downscale the framebuffer before encoding, e.g. "1280x720". `vnc` only; absent = native. */
		scale: z
			.string()
			.regex(/^\d{1,5}x\d{1,5}$/)
			.optional(),
		/** Framebuffer colour depth. `vnc` only; absent = the board's default. */
		depth: z.union([z.literal(8), z.literal(16), z.literal(24), z.literal(32)]).optional()
	}),
	'tunnel.close': z.object({ sessionId: z.string().uuid(), reason: z.string() }),
	error: z.object({ code: z.string(), message: z.string() }),

	// agent -> gateway
	auth: z.object({ deviceId: z.string(), signature: z.string() }),
	hello: z.object({
		agentVersion: z.string(),
		hostname: z.string(),
		osPrettyName: z.string(),
		etapVersion: z.string().nullable(),
		kernel: z.string(),
		displayServer: z.enum(['x11', 'wayland', 'none']),
		capabilities: z.array(z.string()),
		bootTime: z.number()
	}),
	heartbeat: z.object({ uptimeSec: z.number() }),
	telemetry: z.object({
		cpuPct: z.number(),
		load1: z.number(),
		memUsedMb: z.number(),
		memTotalMb: z.number(),
		diskUsedGb: z.number(),
		diskTotalGb: z.number(),
		tempC: z.number().nullable(),
		uptimeSec: z.number(),
		activeUser: z.string().nullable(),
		screenOn: z.boolean().nullable(),
		volumePct: z.number().nullable(),
		/** Absent from older agents; refreshes `device.displayServer` after a login made post-hello. */
		displayServer: z.enum(['x11', 'wayland', 'none']).optional(),
		net: z.array(netIface)
	}),
	inventory: z.object({
		hardware: z.object({
			vendor: z.string(),
			model: z.string(),
			serial: z.string(),
			cpuModel: z.string(),
			cpuCores: z.number().int(),
			memTotalMb: z.number(),
			diskTotalGb: z.number(),
			resolution: z.string().nullable()
		}),
		/** `full: true` replaces the package list; otherwise apply `installed` + `removed` as a diff. */
		packages: z.object({
			full: z.boolean(),
			installed: z.array(z.object({ name: z.string(), version: z.string() })),
			removed: z.array(z.string())
		}),
		upgradable: z.array(z.object({ name: z.string(), current: z.string(), candidate: z.string() })),
		/** Board's entry in MEB's ETA Kayıt registry; absent when unknown (keep the last value). */
		etaRegistration: etaRegistration.optional()
	}),
	'cmd.ack': z.object({ commandId: z.string() }),
	'cmd.progress': z.object({
		commandId: z.string(),
		pct: z.number().min(0).max(100),
		message: z.string()
	}),
	'cmd.result': z.object({
		commandId: z.string(),
		ok: z.boolean(),
		exitCode: z.number().int().nullable(),
		/** Combined stdout/stderr, truncated by the agent to 64 KiB. */
		output: z.string(),
		error: z.string().nullable(),
		/** Kind-specific result data, e.g. `{ pngBase64 }` for screenshot. */
		data: z.record(z.string(), z.unknown()).nullable()
	}),
	event: z.object({
		kind: z.enum([
			'boot',
			'shutdown',
			'login',
			'logout',
			'usb_insert',
			'usb_remove',
			'agent_error'
		]),
		message: z.string(),
		data: z.record(z.string(), z.unknown()).nullable()
	}),
	'tunnel.ready': z.object({
		sessionId: z.string().uuid(),
		ok: z.boolean(),
		error: z.string().nullable()
	})
} as const;

export type MessageType = keyof typeof payloads;
export type Payload<T extends MessageType> = z.infer<(typeof payloads)[T]>;

export const envelope = z.object({
	v: z.literal(PROTOCOL_VERSION),
	type: z.string(),
	id: z.string(),
	ts: z.number(),
	payload: z.unknown()
});

export type Message<T extends MessageType = MessageType> = {
	v: typeof PROTOCOL_VERSION;
	type: T;
	id: string;
	ts: number;
	payload: Payload<T>;
};

export class ProtocolError extends Error {}

/** Parse and validate one text frame. Throws `ProtocolError` on anything malformed. */
export function decode(raw: string): Message {
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		throw new ProtocolError('invalid JSON');
	}
	const env = envelope.safeParse(json);
	if (!env.success) throw new ProtocolError(`invalid envelope: ${env.error.message}`);
	// Own-property lookup only: `payloads[type]` would otherwise walk the prototype chain
	// (e.g. "toString", "constructor") and hand back a function instead of a schema.
	if (!Object.hasOwn(payloads, env.data.type)) {
		throw new ProtocolError(`unknown message type: ${env.data.type}`);
	}
	const schema = payloads[env.data.type as MessageType];
	const payload = schema.safeParse(env.data.payload);
	if (!payload.success) {
		throw new ProtocolError(`invalid ${env.data.type} payload: ${payload.error.message}`);
	}
	return { ...env.data, type: env.data.type as MessageType, payload: payload.data } as Message;
}

export function encode<T extends MessageType>(type: T, payload: Payload<T>): string {
	const msg: Message<T> = {
		v: PROTOCOL_VERSION,
		type,
		id: crypto.randomUUID(),
		ts: Date.now(),
		payload
	};
	return JSON.stringify(msg);
}

// ---------------------------------------------------------------------------
// Binary tunnel frames: [1 byte kind][16 bytes session uuid][data]
// ---------------------------------------------------------------------------

export const TUNNEL_DATA = 1;

export function uuidToBytes(uuid: string): Uint8Array {
	const hex = uuid.replaceAll('-', '');
	const out = new Uint8Array(16);
	for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export function bytesToUuid(b: Uint8Array): string {
	const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function encodeTunnelFrame(sessionId: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(17 + data.length);
	out[0] = TUNNEL_DATA;
	out.set(uuidToBytes(sessionId), 1);
	out.set(data, 17);
	return out;
}

export function decodeTunnelFrame(frame: Uint8Array): { sessionId: string; data: Uint8Array } {
	if (frame.length < 17 || frame[0] !== TUNNEL_DATA) throw new ProtocolError('bad tunnel frame');
	return { sessionId: bytesToUuid(frame.subarray(1, 17)), data: frame.subarray(17) };
}

// ---------------------------------------------------------------------------
// Terminal (`pty`) tunnel payloads, browser -> agent. Agent -> browser is raw
// PTY output. The gateway relays these bytes without reading them.
// ---------------------------------------------------------------------------

export const PTY_INPUT = 0;
export const PTY_RESIZE = 1;

export function encodePtyInput(data: Uint8Array): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(1 + data.length);
	out[0] = PTY_INPUT;
	out.set(data, 1);
	return out;
}

export function encodePtyResize(cols: number, rows: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(5);
	const v = new DataView(out.buffer);
	v.setUint8(0, PTY_RESIZE);
	v.setUint16(1, cols);
	v.setUint16(3, rows);
	return out;
}

// ---------------------------------------------------------------------------
// Enrollment (HTTP, handled by the web app at POST /api/enroll)
// ---------------------------------------------------------------------------

export const enrollRequest = z.object({
	token: z.string(),
	publicKey: z.string(),
	hostname: z.string(),
	serial: z.string(),
	macs: z.array(z.string()),
	agentVersion: z.string()
});
export type EnrollRequest = z.infer<typeof enrollRequest>;

export const enrollResponse = z.object({
	deviceId: z.string(),
	gatewayUrl: z.string(),
	signingPublicKey: z.string()
});
export type EnrollResponse = z.infer<typeof enrollResponse>;
