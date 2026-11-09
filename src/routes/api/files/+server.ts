import { error, json } from '@sveltejs/kit';
import { MAX_FILE_BYTES, saveFile } from '$lib/server/files';
import { authorize } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

/** Upload a file that is then pushed to boards with `push_file` / `play_video`. */
export const POST: RequestHandler = async ({ locals, request }) => {
	authorize(locals, 'command');
	const form = await request.formData().catch(() => null);
	const file = form?.get('file');
	if (!(file instanceof File)) error(400, 'file is required');
	if (file.size === 0) error(400, 'file is empty');
	if (file.size > MAX_FILE_BYTES) error(413, 'file is too large');

	const bytes = new Uint8Array(await file.arrayBuffer());
	const meta = await saveFile({ name: file.name, bytes });
	return json({
		id: meta.id,
		fileName: meta.fileName,
		size: meta.size,
		sha256: meta.sha256
	});
};
