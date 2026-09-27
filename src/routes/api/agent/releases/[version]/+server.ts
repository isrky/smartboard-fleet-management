import { error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db } from '$lib/server/db';
import { agentRelease } from '$lib/server/db/schema';
import { releaseDir } from '$lib/server/releases';
import type { RequestHandler } from './$types';

/**
 * Agent binaries / .deb packages. Public on purpose: agents download self-updates here
 * (integrity comes from the signed sha256, not from access control), and IT staff
 * fetch the .deb for installation. `latest` resolves to the newest release.
 */
export const GET: RequestHandler = async ({ params }) => {
	const rows = await db.select().from(agentRelease);
	const release =
		params.version === 'latest'
			? rows.sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())[0]
			: rows.find((r) => r.version === params.version);
	if (!release) error(404, 'Release not found');
	const data = await readFile(join(releaseDir(), release.fileName)).catch(() => null);
	if (!data) error(404, 'Release file missing');
	return new Response(data, {
		headers: {
			'content-type': 'application/octet-stream',
			'content-disposition': `attachment; filename="${release.fileName}"`,
			'x-sha256': release.sha256
		}
	});
};
