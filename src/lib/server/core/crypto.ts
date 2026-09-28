// Ed25519 + HMAC helpers on node:crypto (works in Node and Bun).
import {
	createHash,
	createHmac,
	createPrivateKey,
	createPublicKey,
	randomBytes,
	sign,
	timingSafeEqual,
	verify,
	type KeyObject
} from 'node:crypto';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function sha256Hex(data: string | Uint8Array): string {
	return createHash('sha256').update(data).digest('hex');
}

export function randomToken(bytes = 24): string {
	return randomBytes(bytes).toString('base64url');
}

// Crockford base32: no I/L/O/U, so codes survive being read aloud and typed on a board.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Enrollment code a technician types by hand: 12 chars (60 bits) as ABCD-EFGH-JKMN. */
export function enrollCode(): string {
	const bytes = randomBytes(12);
	let s = '';
	for (const b of bytes) s += CROCKFORD[b & 31];
	return s.match(/.{4}/g)!.join('-');
}

/**
 * Canonical form of an enrollment token before hashing. Codes are case-insensitive,
 * ignore dashes/spaces and fold look-alikes (I/L→1, O→0). Legacy base64url tokens
 * (which contain lowercase letters or `_`) are left untouched.
 */
export function normalizeEnrollToken(token: string): string {
	const t = token.trim();
	const compact = t.replace(/[\s-]/g, '').toUpperCase();
	if (compact.length !== 12 || !/^[0-9A-Z]+$/.test(compact)) return t;
	const folded = compact.replace(/[IL]/g, '1').replace(/O/g, '0');
	return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(folded) ? folded : t;
}

/** Derive a purpose-specific secret from a master secret (used when a dedicated env var is unset). */
export function deriveSecret(master: string, purpose: string): Buffer {
	return createHmac('sha256', master).update(`smartboard-fleet:${purpose}`).digest();
}

export function publicKeyFromRaw(rawBase64: string): KeyObject {
	const raw = Buffer.from(rawBase64, 'base64');
	if (raw.length !== 32) throw new Error('Ed25519 public key must be 32 bytes');
	return createPublicKey({
		key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
		format: 'der',
		type: 'spki'
	});
}

export function verifyEd25519(publicKeyBase64: string, message: string, signatureBase64: string) {
	try {
		return verify(
			null,
			Buffer.from(message),
			publicKeyFromRaw(publicKeyBase64),
			Buffer.from(signatureBase64, 'base64')
		);
	} catch {
		return false;
	}
}

/** Server signing key for scripts and agent releases, from a 32-byte seed. */
export class Signer {
	readonly #key: KeyObject;
	readonly publicKeyBase64: string;

	constructor(seed: Uint8Array) {
		if (seed.length !== 32) throw new Error('signing seed must be 32 bytes');
		this.#key = createPrivateKey({
			key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
			format: 'der',
			type: 'pkcs8'
		});
		const spki = createPublicKey(this.#key).export({ format: 'der', type: 'spki' });
		this.publicKeyBase64 = spki.subarray(spki.length - 32).toString('base64');
	}

	/** Sign the ASCII hex digest, as the agent expects for run_script / agent_update. */
	signDigest(sha256HexDigest: string): string {
		return sign(null, Buffer.from(sha256HexDigest), this.#key).toString('base64');
	}
}

export function hmacEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	return ab.length === bb.length && timingSafeEqual(ab, bb);
}
