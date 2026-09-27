import { error, json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import {
	existingRelease,
	pruneCiReleases,
	saveRelease,
	type ReleaseUpload
} from '$lib/server/admin/releases';
import {
	bearerMatches,
	checkReleaseFile,
	MAX_RELEASE_BYTES,
	parseCiReleaseMeta,
	releaseKinds,
	validateVersion
} from '$lib/server/admin/validation';
import { audit } from '$lib/server/audit';
import { sha256Hex } from '$lib/server/core/crypto';
import type { RequestHandler } from './$types';

const bad = (code: string, status = 400) => json({ error: code }, { status });

/**
 * CI publish (GitHub Actions, .github/workflows/agent.yml). Multipart: version, channel,
 * notes, commit, repo, run_url + files `deb` and/or `binary`. The server signs the files
 * with its own key, exactly like a manual upload. Disabled unless AGENT_RELEASE_TOKEN is set.
 * Re-publishing identical bytes for an existing version is a no-op, so job re-runs succeed.
 */
export const POST: RequestHandler = async (event) => {
	const token = env.AGENT_RELEASE_TOKEN ?? '';
	if (!token) error(404, 'Not found');
	if (!bearerMatches(event.request.headers.get('authorization'), token))
		return bad('unauthorized', 401);

	const form = await event.request.formData();
	const version = validateVersion(String(form.get('version') ?? '').trim());
	if (!version.ok) return bad(version.error);
	const meta = parseCiReleaseMeta(form);
	if (!meta.ok) return bad(meta.error);
	const notes =
		String(form.get('notes') ?? '')
			.trim()
			.slice(0, 2000) || null;

	const files: ReleaseUpload[] = [];
	for (const kind of releaseKinds) {
		const f = form.get(kind);
		if (!(f instanceof File) || f.size === 0) continue;
		if (f.size > MAX_RELEASE_BYTES) return bad('file_too_large', 413);
		const bytes = new Uint8Array(await f.arrayBuffer());
		const detected = checkReleaseFile(bytes.byteLength, bytes.subarray(0, 32));
		if (!detected.ok) return bad(detected.error);
		if (detected.value !== kind) return bad('file_type');
		files.push({ kind, bytes });
	}
	if (files.length === 0) return bad('file_missing');

	// A re-run of the same CI build (same commit) is fine; different bytes under a taken
	// version are not.
	const existing = await existingRelease(version.value);
	if (existing) {
		const sameCommit = !!meta.value.commitSha && existing.commitSha === meta.value.commitSha;
		const sameBytes = files.every((f) => existing.digests[f.kind] === sha256Hex(f.bytes));
		return sameCommit || sameBytes
			? json({ version: version.value, existing: true })
			: bad('version_exists', 409);
	}

	const saved = await saveRelease({
		version: version.value,
		files,
		notes,
		source: 'ci',
		...meta.value
	});
	await audit(
		event,
		'agent_release.publish',
		{ type: 'agent_release', id: version.value },
		{ ...meta.value, files: saved }
	);
	const pruned = await pruneCiReleases();
	return json({ version: version.value, files: saved, pruned }, { status: 201 });
};
