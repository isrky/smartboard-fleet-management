import { env } from '$env/dynamic/private';
import { and, desc, eq } from 'drizzle-orm';
import { resolve } from 'node:path';
import { db } from './db';
import { agentRelease, agentReleaseFile } from './db/schema';
import type { ReleaseKind } from './admin/validation';

/** Directory holding uploaded agent release files (.deb / binaries). */
export function releaseDir() {
	return resolve(env.AGENT_RELEASE_DIR || 'data/releases');
}

/**
 * The file of `kind` for a release. `latest` is the newest stable release that has one
 * (the installer one-liner must never pick up a CI build), else the newest of any channel.
 */
export async function findReleaseFile(version: string, kind: ReleaseKind) {
	const rows = await db
		.select({
			version: agentRelease.version,
			channel: agentRelease.channel,
			fileName: agentReleaseFile.fileName,
			sha256: agentReleaseFile.sha256,
			signature: agentReleaseFile.signature
		})
		.from(agentReleaseFile)
		.innerJoin(agentRelease, eq(agentRelease.version, agentReleaseFile.version))
		.where(
			and(
				eq(agentReleaseFile.kind, kind),
				version === 'latest' ? undefined : eq(agentRelease.version, version)
			)
		)
		.orderBy(desc(agentRelease.uploadedAt));
	if (version !== 'latest') return rows[0] ?? null;
	return rows.find((r) => r.channel === 'stable') ?? rows[0] ?? null;
}
