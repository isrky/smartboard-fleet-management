import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { command } from '$lib/server/db/schema';
import { loadScopedDevice } from '$lib/server/devices/fleet';
import { authorize } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One command of one board, including its result (output, error, screenshot data). */
export const GET: RequestHandler = async ({ locals, params }) => {
	const scope = authorize(locals, 'view');
	const d = await loadScopedDevice(scope, params.id);
	if (!UUID.test(params.commandId)) error(404, 'Not found');
	const [row] = await db
		.select({
			id: command.id,
			kind: command.kind,
			status: command.status,
			progress: command.progress,
			progressMessage: command.progressMessage,
			result: command.result,
			createdAt: command.createdAt,
			finishedAt: command.finishedAt
		})
		.from(command)
		.where(and(eq(command.id, params.commandId), eq(command.deviceId, d.id)));
	if (!row) error(404, 'Not found');
	return json(row, { headers: { 'cache-control': 'private, no-store' } });
};
