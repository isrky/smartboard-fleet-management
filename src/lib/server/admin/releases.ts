// Agent releases (manual uploads and CI publishes). Bytes go to releaseDir(); the DB keeps
// sha256 + signature per file.
import { desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { signContent } from '../commands';
import { db } from '../db';
import { agentRelease, agentReleaseFile, device } from '../db/schema';
import { releaseDir } from '../releases';
import { ciReleasesToPrune, releaseFileName, type ReleaseKind } from './validation';

export async function listReleases() {
	const [rows, files] = await Promise.all([
		db.select().from(agentRelease).orderBy(desc(agentRelease.uploadedAt)),
		db.select().from(agentReleaseFile)
	]);
	return Promise.all(
		rows.map(async (r) => ({
			...r,
			files: await Promise.all(
				files
					.filter((f) => f.version === r.version)
					.sort((a, b) => a.kind.localeCompare(b.kind))
					.map(async (f) => {
						const size = await stat(join(releaseDir(), f.fileName))
							.then((s) => s.size)
							.catch(() => null);
						return {
							kind: f.kind,
							fileName: f.fileName,
							sha256: f.sha256,
							size,
							missing: size === null
						};
					})
			)
		}))
	);
}

export async function releaseExists(version: string) {
	const [row] = await db
		.select({ v: agentRelease.version })
		.from(agentRelease)
		.where(eq(agentRelease.version, version));
	return !!row;
}

/** Commit + sha256 per kind of an existing release (null if none), for idempotent CI re-runs. */
export async function existingRelease(version: string) {
	const [row] = await db
		.select({ commitSha: agentRelease.commitSha })
		.from(agentRelease)
		.where(eq(agentRelease.version, version));
	if (!row) return null;
	const files = await db
		.select({ kind: agentReleaseFile.kind, sha256: agentReleaseFile.sha256 })
		.from(agentReleaseFile)
		.where(eq(agentReleaseFile.version, version));
	return {
		commitSha: row.commitSha,
		digests: Object.fromEntries(files.map((f) => [f.kind, f.sha256])) as Partial<
			Record<ReleaseKind, string>
		>
	};
}

export type ReleaseUpload = { kind: ReleaseKind; bytes: Uint8Array };

export async function saveRelease(opts: {
	version: string;
	files: ReleaseUpload[];
	notes: string | null;
	channel?: 'stable' | 'ci';
	source?: 'upload' | 'ci';
	commitSha?: string | null;
	repoUrl?: string | null;
	runUrl?: string | null;
}) {
	const dir = releaseDir();
	await mkdir(dir, { recursive: true });
	const saved = opts.files.map((f) => ({
		kind: f.kind,
		bytes: f.bytes,
		fileName: releaseFileName(opts.version, f.kind),
		...signContent(f.bytes)
	}));
	// Write to unique temp names and rename only after the DB commit. File names are derived
	// from the version, so a losing concurrent publish must not clobber (or unlink) the winner's
	// already-published files.
	const tmp = saved.map((f) => ({
		...f,
		tmp: join(dir, `.tmp-${crypto.randomUUID()}-${f.fileName}`)
	}));
	try {
		for (const f of tmp) await writeFile(f.tmp, f.bytes, { mode: 0o644 });
		await db.transaction(async (tx) => {
			await tx.insert(agentRelease).values({
				version: opts.version,
				notes: opts.notes,
				channel: opts.channel ?? 'stable',
				source: opts.source ?? 'upload',
				commitSha: opts.commitSha ?? null,
				repoUrl: opts.repoUrl ?? null,
				runUrl: opts.runUrl ?? null
			});
			await tx.insert(agentReleaseFile).values(
				tmp.map((f) => ({
					version: opts.version,
					kind: f.kind,
					fileName: f.fileName,
					sha256: f.sha256,
					signature: f.signature,
					size: f.bytes.byteLength
				}))
			);
		});
		for (const f of tmp) await rename(f.tmp, join(dir, f.fileName));
	} catch (e) {
		await Promise.all(tmp.map((f) => unlink(f.tmp).catch(() => {})));
		throw e;
	}
	return saved.map((f) => ({
		kind: f.kind,
		fileName: f.fileName,
		sha256: f.sha256,
		size: f.bytes.byteLength
	}));
}

/** Drop old CI builds (rows + files) that no board still reports. Returns the removed versions. */
export async function pruneCiReleases(keep = 20) {
	const [rows, running] = await Promise.all([
		db
			.select({ version: agentRelease.version, channel: agentRelease.channel })
			.from(agentRelease)
			.orderBy(desc(agentRelease.uploadedAt)),
		db.selectDistinct({ v: device.agentVersion }).from(device).where(isNotNull(device.agentVersion))
	]);
	const doomed = ciReleasesToPrune(rows, new Set(running.map((r) => r.v ?? '')), keep);
	if (doomed.length === 0) return [];
	const files = await db
		.select({ fileName: agentReleaseFile.fileName })
		.from(agentReleaseFile)
		.where(inArray(agentReleaseFile.version, doomed));
	await db.delete(agentRelease).where(inArray(agentRelease.version, doomed));
	await Promise.all(files.map((f) => unlink(join(releaseDir(), f.fileName)).catch(() => {})));
	return doomed;
}
