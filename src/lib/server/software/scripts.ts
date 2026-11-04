// Script library persistence. Every stored body is hashed and signed with the server
// key exactly as the agent verifies it (Ed25519 over the ASCII sha256 hex digest).
import { asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { signContent } from '$lib/server/commands';
import { sha256Hex, verifyEd25519 } from '$lib/server/core/crypto';
import { db } from '$lib/server/db';
import { school, script, user } from '$lib/server/db/schema';
import { secrets } from '$lib/server/secrets';
import type { ScriptInput } from './script-form';

/** Short, human-comparable id of the signing key agents were configured with. */
export function signerFingerprint(): string {
	return sha256Hex(secrets.signer.publicKeyBase64).slice(0, 16);
}

/** True when the body matches its digest and the digest is signed by the current key. */
export function signatureValid(s: { body: string; sha256: string; signature: string }): boolean {
	return (
		sha256Hex(s.body) === s.sha256 &&
		verifyEd25519(secrets.signer.publicKeyBase64, s.sha256, s.signature)
	);
}

export async function listScripts(schoolIds: string[] | null) {
	// null schoolIds = superadmin. Everyone else sees the shared (school-less) scripts plus
	// the scripts that belong to their own schools.
	const visible =
		schoolIds === null
			? undefined
			: or(isNull(script.schoolId), inArray(script.schoolId, schoolIds));
	const rows = await db
		.select({
			id: script.id,
			schoolId: script.schoolId,
			schoolName: school.name,
			name: script.name,
			description: script.description,
			interpreter: script.interpreter,
			version: script.version,
			timeoutSec: script.timeoutSec,
			body: script.body,
			sha256: script.sha256,
			signature: script.signature,
			updatedAt: script.updatedAt,
			updatedById: script.updatedBy,
			updatedBy: user.name
		})
		.from(script)
		.leftJoin(user, eq(user.id, script.updatedBy))
		.leftJoin(school, eq(school.id, script.schoolId))
		.where(visible)
		.orderBy(asc(script.name));
	return rows.map(({ body, signature, ...r }) => ({
		...r,
		lines: body.split('\n').length - (body.endsWith('\n') ? 1 : 0),
		signed: signatureValid({ body, sha256: r.sha256, signature })
	}));
}

export async function getScript(id: string) {
	const [row] = await db
		.select({ s: script, updatedByName: user.name, schoolName: school.name })
		.from(script)
		.leftJoin(user, eq(user.id, script.updatedBy))
		.leftJoin(school, eq(school.id, script.schoolId))
		.where(eq(script.id, id));
	if (!row) return null;
	return {
		...row.s,
		updatedByName: row.updatedByName,
		schoolName: row.schoolName,
		signed: signatureValid(row.s)
	};
}

export async function createScript(input: ScriptInput, userId: string, schoolId: string | null) {
	const { sha256, signature } = signContent(input.body);
	const [row] = await db
		.insert(script)
		.values({
			...input,
			schoolId,
			sha256,
			signature,
			version: 1,
			updatedBy: userId,
			updatedAt: new Date()
		})
		.returning({ id: script.id, version: script.version, sha256: script.sha256 });
	return row;
}

/** Saves a new version: bumps `version`, re-hashes and re-signs the body. */
export async function updateScript(id: string, input: ScriptInput, userId: string) {
	const { sha256, signature } = signContent(input.body);
	const [row] = await db
		.update(script)
		.set({
			...input,
			sha256,
			signature,
			version: sql`${script.version} + 1`,
			updatedBy: userId,
			updatedAt: new Date()
		})
		.where(eq(script.id, id))
		.returning({ id: script.id, version: script.version, sha256: script.sha256 });
	return row ?? null;
}
