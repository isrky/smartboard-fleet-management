// Pure validation for the admin pages (enrollment, users, agent settings, releases).
// No DB / $env imports so it can be unit-tested directly.
import { roles, type Role } from '../db/schema/fleet';

export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

const ok = <T>(value: T) => ({ ok: true as const, value });
const err = <E extends string>(error: E) => ({ ok: false as const, error });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID.test(v);

function str(form: FormData, key: string): string {
	const v = form.get(key);
	return typeof v === 'string' ? v.trim() : '';
}

// ---------------------------------------------------------------------------
// Enrollment tokens
// ---------------------------------------------------------------------------

export const expiryOptions = { '1d': 1, '7d': 7, '30d': 30 } as const;
export type ExpiryOption = keyof typeof expiryOptions;
export const MAX_TOKEN_USES = 500;

export type TokenInput = {
	schoolId: string;
	roomId: string | null;
	label: string;
	maxUses: number;
	expiresAt: Date;
};
export type TokenError =
	'invalid_school' | 'invalid_room' | 'invalid_label' | 'invalid_max_uses' | 'invalid_expiry';

export function parseTokenForm(form: FormData, now = Date.now()): Result<TokenInput, TokenError> {
	const schoolId = str(form, 'schoolId');
	if (!isUuid(schoolId)) return err('invalid_school');
	const room = str(form, 'roomId');
	if (room && !isUuid(room)) return err('invalid_room');
	const label = str(form, 'label');
	if (label.length < 1 || label.length > 80) return err('invalid_label');
	const maxUses = Number(str(form, 'maxUses'));
	if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > MAX_TOKEN_USES)
		return err('invalid_max_uses');
	const expiry = str(form, 'expiry');
	if (!Object.hasOwn(expiryOptions, expiry)) return err('invalid_expiry');
	const days = expiryOptions[expiry as ExpiryOption];
	return ok({
		schoolId,
		roomId: room || null,
		label,
		maxUses,
		expiresAt: new Date(now + days * 24 * 3600_000)
	});
}

/** One-liner an IT person pastes into the board's terminal. */
export function installCommand(origin: string, token: string): string {
	const base = origin.replace(/\/$/, '');
	return (
		`wget -qO /tmp/etap-agent.deb ${base}/api/agent/releases/latest` +
		` && sudo apt install -y /tmp/etap-agent.deb` +
		` && sudo etap-agent enroll --server ${base} --token ${token}`
	);
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type UserError =
	| 'invalid_name'
	| 'invalid_email'
	| 'invalid_role'
	| 'invalid_password'
	| 'invalid_schools'
	| 'invalid_locale';

export function validatePassword(pw: string): Result<string, 'invalid_password'> {
	return pw.length >= MIN_PASSWORD && pw.length <= MAX_PASSWORD ? ok(pw) : err('invalid_password');
}

export function validateName(name: string): Result<string, 'invalid_name'> {
	const n = name.trim();
	return n.length >= 2 && n.length <= 100 ? ok(n) : err('invalid_name');
}

export function parseRole(value: string): Result<Role, 'invalid_role'> {
	return (roles as readonly string[]).includes(value) ? ok(value as Role) : err('invalid_role');
}

/** Schools only matter for non-superadmins; school admins/technicians/viewers need at least one. */
export function parseSchools(values: string[], role: Role): Result<string[], 'invalid_schools'> {
	const ids = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
	if (ids.some((id) => !isUuid(id))) return err('invalid_schools');
	if (role === 'superadmin') return ok([]);
	return ids.length > 0 ? ok(ids) : err('invalid_schools');
}

export type NewUser = {
	name: string;
	email: string;
	role: Role;
	schoolIds: string[];
	password: string;
};

export function parseNewUserForm(form: FormData): Result<NewUser, UserError> {
	const name = validateName(str(form, 'name'));
	if (!name.ok) return name;
	const email = str(form, 'email').toLowerCase();
	if (!EMAIL.test(email) || email.length > 254) return err('invalid_email');
	const role = parseRole(str(form, 'role'));
	if (!role.ok) return role;
	const schools = parseSchools(form.getAll('schoolIds').map(String), role.value);
	if (!schools.ok) return schools;
	const password = validatePassword(String(form.get('password') ?? ''));
	if (!password.ok) return password;
	return ok({
		name: name.value,
		email,
		role: role.value,
		schoolIds: schools.value,
		password: password.value
	});
}

export type AccessChange = { userId: string; role: Role; schoolIds: string[] };

export function parseAccessForm(form: FormData): Result<AccessChange, UserError | 'not_found'> {
	const userId = str(form, 'userId');
	if (!userId || userId.length > 64) return err('not_found');
	const role = parseRole(str(form, 'role'));
	if (!role.ok) return role;
	const schools = parseSchools(form.getAll('schoolIds').map(String), role.value);
	if (!schools.ok) return schools;
	return ok({ userId, role: role.value, schoolIds: schools.value });
}

export const locales = ['tr', 'en'] as const;
export type Locale = (typeof locales)[number];

export function parseLocale(value: string): Result<Locale, 'invalid_locale'> {
	return (locales as readonly string[]).includes(value)
		? ok(value as Locale)
		: err('invalid_locale');
}

export type GuardError = 'last_superadmin' | 'self_change';

/**
 * Safety rules for role changes / locking / deleting:
 * nobody changes their own role or locks/deletes themselves, and the last superadmin stays.
 */
export function guardAccountChange(opts: {
	actorId: string;
	targetId: string;
	targetRole: Role;
	/** New role, or null when the account is being locked/deleted. */
	nextRole: Role | null;
	superadminCount: number;
}): GuardError | null {
	const { actorId, targetId, targetRole, nextRole, superadminCount } = opts;
	if (actorId === targetId && nextRole !== targetRole) return 'self_change';
	if (targetRole === 'superadmin' && nextRole !== 'superadmin' && superadminCount <= 1)
		return 'last_superadmin';
	return null;
}

// ---------------------------------------------------------------------------
// Agent settings
// ---------------------------------------------------------------------------

export const intervalBounds = {
	heartbeatSec: { min: 10, max: 300 },
	telemetrySec: { min: 15, max: 3600 },
	inventorySec: { min: 600, max: 86_400 }
} as const;

export type AgentSettingsInput = {
	heartbeatSec: number;
	telemetrySec: number;
	inventorySec: number;
	remoteConsentRequired: boolean;
};
export type AgentSettingsError = 'invalid_heartbeat' | 'invalid_telemetry' | 'invalid_inventory';

export function parseAgentSettingsForm(
	form: FormData
): Result<AgentSettingsInput, AgentSettingsError> {
	const num = (key: keyof typeof intervalBounds) => {
		const v = Number(str(form, key));
		const b = intervalBounds[key];
		return Number.isInteger(v) && v >= b.min && v <= b.max ? v : null;
	};
	const heartbeatSec = num('heartbeatSec');
	if (heartbeatSec === null) return err('invalid_heartbeat');
	const telemetrySec = num('telemetrySec');
	if (telemetrySec === null) return err('invalid_telemetry');
	const inventorySec = num('inventorySec');
	if (inventorySec === null) return err('invalid_inventory');
	const consent = str(form, 'remoteConsentRequired');
	return ok({
		heartbeatSec,
		telemetrySec,
		inventorySec,
		remoteConsentRequired: consent === 'on' || consent === 'true'
	});
}

// ---------------------------------------------------------------------------
// Agent releases
// ---------------------------------------------------------------------------

export const MAX_RELEASE_BYTES = 100 * 1024 * 1024;
/** semver-ish: 1.4.0, 1.4.0-rc.1, 1.4.0+etap23 */
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z][0-9A-Za-z.-]{0,40})?$/;

export function validateVersion(v: string): Result<string, 'invalid_version'> {
	return VERSION.test(v) ? ok(v) : err('invalid_version');
}

export type ReleaseKind = 'deb' | 'binary';
export type ReleaseFileError = 'file_missing' | 'file_too_large' | 'file_type';

const DEB_MAGIC = new TextEncoder().encode('!<arch>\ndebian-binary');
const ELF_MAGIC = new Uint8Array([0x7f, 0x45, 0x4c, 0x46]);

function startsWith(bytes: Uint8Array, prefix: Uint8Array) {
	if (bytes.length < prefix.length) return false;
	return prefix.every((b, i) => bytes[i] === b);
}

/** Detect a Debian package or an ELF executable by magic bytes (never trust the file name). */
export function detectReleaseKind(bytes: Uint8Array): ReleaseKind | null {
	if (startsWith(bytes, DEB_MAGIC)) return 'deb';
	if (startsWith(bytes, ELF_MAGIC)) return 'binary';
	return null;
}

export function checkReleaseFile(
	size: number,
	head: Uint8Array
): Result<ReleaseKind, ReleaseFileError> {
	if (size === 0) return err('file_missing');
	if (size > MAX_RELEASE_BYTES) return err('file_too_large');
	const kind = detectReleaseKind(head);
	return kind ? ok(kind) : err('file_type');
}

/** Stored file name; derived from the validated version only. */
export function releaseFileName(version: string, kind: ReleaseKind): string {
	const safe = version.replace(/[^0-9A-Za-z.+-]/g, '_');
	return kind === 'deb' ? `etap-agent_${safe}.deb` : `etap-agent_${safe}`;
}

export const releaseKinds = ['deb', 'binary'] as const satisfies readonly ReleaseKind[];

/** Constant-time check of an `Authorization: Bearer …` header against the configured token. */
export function bearerMatches(header: string | null, token: string): boolean {
	if (!token || !header?.startsWith('Bearer ')) return false;
	const a = new TextEncoder().encode(header.slice(7).trim());
	const b = new TextEncoder().encode(token);
	let diff = a.length ^ b.length;
	for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
	return diff === 0;
}

export type CiReleaseMeta = {
	channel: 'stable' | 'ci';
	commitSha: string | null;
	repoUrl: string | null;
	runUrl: string | null;
};
export type CiMetaError = 'invalid_channel' | 'invalid_commit' | 'invalid_repo' | 'invalid_run_url';

const SHA = /^[0-9a-f]{7,40}$/;
const GITHUB_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/[\w./-]*)?$/;

/** Metadata the CI publish job sends next to the files. Links must stay on github.com. */
export function parseCiReleaseMeta(form: FormData): Result<CiReleaseMeta, CiMetaError> {
	const channel = str(form, 'channel') || 'ci';
	if (channel !== 'stable' && channel !== 'ci') return err('invalid_channel');
	const commit = str(form, 'commit').toLowerCase();
	if (commit && !SHA.test(commit)) return err('invalid_commit');
	const repo = str(form, 'repo').replace(/\/$/, '');
	if (repo && !GITHUB_URL.test(repo)) return err('invalid_repo');
	const run = str(form, 'run_url');
	if (run && !GITHUB_URL.test(run)) return err('invalid_run_url');
	return ok({ channel, commitSha: commit || null, repoUrl: repo || null, runUrl: run || null });
}

/**
 * CI builds pile up (one per push). Keep the newest `keep`, plus anything a board still runs.
 * `rows` must be newest first.
 */
export function ciReleasesToPrune(
	rows: { version: string; channel: string }[],
	inUse: Set<string>,
	keep = 20
): string[] {
	return rows
		.filter((r) => r.channel === 'ci')
		.slice(keep)
		.map((r) => r.version)
		.filter((v) => !inUse.has(v));
}

/** Short, human-comparable fingerprint of a base64 Ed25519 public key's sha256 hex digest. */
export function formatFingerprint(sha256HexDigest: string): string {
	return (sha256HexDigest.slice(0, 32).match(/.{4}/g) ?? []).join(':');
}
