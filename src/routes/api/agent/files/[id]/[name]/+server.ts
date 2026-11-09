// Signed download for a pushed file. The board's agent has no console session, so the token
// in the query string is the credential: it expires and is bound to the file id. The path
// lives under /api/agent/ because that prefix is public in hooks.server.ts.
import { error } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { blobPath, contentTypeFor, readFileMeta, verifyFileToken } from '$lib/server/files';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url }) => {
	const token = url.searchParams.get('token') ?? '';
	if (!verifyFileToken(params.id, token)) error(403, 'Forbidden');
	const meta = await readFileMeta(params.id);
	if (!meta) error(404, 'Not found');

	const stream = Readable.toWeb(createReadStream(blobPath(params.id))) as ReadableStream;
	return new Response(stream, {
		headers: {
			'content-type': contentTypeFor(meta.fileName),
			'content-length': String(meta.size),
			'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
			'cache-control': 'private, max-age=3600'
		}
	});
};
