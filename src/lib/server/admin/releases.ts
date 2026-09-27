// Agent release uploads (superadmin). Bytes go to releaseDir(); the DB keeps sha256 + signature.
import { desc, eq } from 'drizzle-orm';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { signContent } from '../commands';
import { db } from '../db';
import { agentRelease } from '../db/schema';
import { releaseDir } from '../releases';
import { releaseFileName, type ReleaseKind } from './validation';

export async function listReleases() {
	const rows = await db.select().from(agentRelease).orderBy(desc(agentRelease.uploadedAt));
	return Promise.all(
		rows.map(async (r) => {
			const size = await stat(join(releaseDir(), r.fileName))
				.then((s) => s.size)
				.catch(() => null);
			return { ...r, size, missing: size === null };
		})
	);
}

export async function releaseExists(version: string) {
	const [row] = await db
		.select({ v: agentRelease.version })
		.from(agentRelease)
		.where(eq(agentRelease.version, version));
	return !!row;
}

export async function saveRelease(opts: {
	version: string;
	kind: ReleaseKind;
	bytes: Uint8Array;
	notes: string | null;
}) {
	const dir = releaseDir();
	await mkdir(dir, { recursive: true });
	const fileName = releaseFileName(opts.version, opts.kind);
	const path = join(dir, fileName);
	const { sha256, signature } = signContent(opts.bytes);
	await writeFile(path, opts.bytes, { mode: 0o644 });
	try {
		await db
			.insert(agentRelease)
			.values({ version: opts.version, fileName, sha256, signature, notes: opts.notes });
	} catch (e) {
		await unlink(path).catch(() => {});
		throw e;
	}
	return { fileName, sha256 };
}
