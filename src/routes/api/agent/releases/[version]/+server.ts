import { error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findReleaseFile, releaseDir } from '$lib/server/releases';
import type { RequestHandler } from './$types';

/**
 * Agent binaries / .deb packages. Public on purpose: agents download self-updates here
 * (integrity comes from the signed sha256, not from access control), and IT staff
 * fetch the .deb for installation. `?kind=deb|binary` (default deb); `latest` resolves to
 * the newest stable release.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	const kind = url.searchParams.get('kind') ?? 'deb';
	if (kind !== 'deb' && kind !== 'binary') error(400, 'Unknown kind');
	const release = await findReleaseFile(params.version, kind);
	if (!release) error(404, 'Release not found');
	const data = await readFile(join(releaseDir(), release.fileName)).catch(() => null);
	if (!data) error(404, 'Release file missing');
	return new Response(data, {
		headers: {
			'content-type': 'application/octet-stream',
			'content-disposition': `attachment; filename="${release.fileName}"`,
			'x-sha256': release.sha256,
			'x-agent-version': release.version
		}
	});
};
