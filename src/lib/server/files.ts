// Files pushed to boards ("Dosya gönder" / "Video oynat"). Bytes live on the releases volume
// next to the agent binaries, keyed by an opaque id; metadata sits in a sidecar JSON so no
// migration is needed. Agents download over HTTP with a signed, expiring token.
import { env } from '$env/dynamic/private';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { sha256Hex } from './core/crypto';
import { secrets } from './secrets';

/** Cloudflare caps a proxied request body at 100 MB, so leave room for the multipart envelope. */
export const MAX_FILE_BYTES = 95 * 1024 * 1024;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StoredFile = {
	id: string;
	fileName: string;
	size: number;
	sha256: string;
	/** Ed25519 over the ASCII sha256 hex digest, verified by the agent. */
	signature: string;
	uploadedAt: number;
};

/** Reuse the persistent releases volume; fall back to ./data/uploads in development. */
export function uploadDir() {
	if (env.UPLOAD_DIR) return resolve(env.UPLOAD_DIR);
	if (env.AGENT_RELEASE_DIR) return resolve(env.AGENT_RELEASE_DIR, 'uploads');
	return resolve('data/uploads');
}

export function isFileId(id: string) {
	return UUID.test(id);
}

/** Keep the original (Turkish) name but never let it escape the upload directory. */
export function safeFileName(raw: string) {
	const cleaned = raw
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.replace(/[\\/]/g, '-')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '');
	return (cleaned || 'dosya').slice(0, 180);
}

function metaPath(id: string) {
	return join(uploadDir(), id, 'meta.json');
}

export function blobPath(id: string) {
	return join(uploadDir(), id, 'blob');
}

export async function saveFile(opts: { name: string; bytes: Uint8Array }): Promise<StoredFile> {
	const id = randomUUID();
	const dir = join(uploadDir(), id);
	await mkdir(dir, { recursive: true });
	const fileName = safeFileName(opts.name);
	const sha256 = sha256Hex(opts.bytes);
	const meta: StoredFile = {
		id,
		fileName,
		size: opts.bytes.byteLength,
		sha256,
		signature: secrets.signer.signDigest(sha256),
		uploadedAt: Date.now()
	};
	await writeFile(join(dir, 'blob'), opts.bytes, { mode: 0o644 });
	await writeFile(join(dir, 'meta.json'), JSON.stringify(meta), { mode: 0o644 });
	return meta;
}

export async function readFileMeta(id: string): Promise<StoredFile | null> {
	if (!isFileId(id)) return null;
	try {
		const meta = JSON.parse(await readFile(metaPath(id), 'utf8')) as StoredFile;
		if (!meta || meta.id !== id) return null;
		const info = await stat(blobPath(id));
		if (!info.isFile()) return null;
		return meta;
	} catch {
		return null;
	}
}

/** Expiring download token: `<expiry ms>.<hex HMAC(id:expiry)>`. */
export function fileToken(id: string) {
	const exp = Date.now() + TOKEN_TTL_MS;
	const mac = createHmac('sha256', secrets.tunnelSecret).update(`${id}:${exp}`).digest('hex');
	return `${exp}.${mac}`;
}

export function verifyFileToken(id: string, token: string) {
	const [rawExp, mac] = token.split('.');
	const exp = Number(rawExp);
	if (!rawExp || !mac || !Number.isFinite(exp) || exp < Date.now()) return false;
	const expected = createHmac('sha256', secrets.tunnelSecret).update(`${id}:${exp}`).digest('hex');
	if (mac.length !== expected.length) return false;
	return timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'));
}

/** Absolute URL the board can fetch without a console session. */
export function fileUrl(origin: string, id: string, fileName: string) {
	const base = origin.replace(/\/$/, '');
	const name = encodeURIComponent(safeFileName(fileName));
	return `${base}/api/agent/files/${id}/${name}?token=${encodeURIComponent(fileToken(id))}`;
}

const MIME: Record<string, string> = {
	'.mp4': 'video/mp4',
	'.m4v': 'video/mp4',
	'.mkv': 'video/x-matroska',
	'.webm': 'video/webm',
	'.mov': 'video/quicktime',
	'.avi': 'video/x-msvideo',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.pdf': 'application/pdf',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.doc': 'application/msword',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.ppt': 'application/vnd.ms-powerpoint',
	'.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	'.xls': 'application/vnd.ms-excel',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'.txt': 'text/plain; charset=utf-8',
	'.zip': 'application/zip'
};

export function contentTypeFor(fileName: string) {
	return MIME[extname(fileName).toLowerCase()] ?? 'application/octet-stream';
}
