import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { commandKinds, type CommandKind } from '$lib/protocol';
import { audit } from '$lib/server/audit';
import { createCommands, privilegedKinds } from '$lib/server/commands';
import type { JobTarget } from '$lib/server/db/schema/fleet';
import { authorize, can } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

const body = z.object({
	kind: z.enum(commandKinds as [CommandKind, ...CommandKind[]]),
	args: z.record(z.string(), z.unknown()).default({}),
	target: z.object({
		schoolIds: z.array(z.string().uuid()).optional(),
		roomIds: z.array(z.string().uuid()).optional(),
		groupIds: z.array(z.string().uuid()).optional(),
		deviceIds: z.array(z.string().uuid()).optional()
	}),
	name: z.string().max(200).optional()
});

/** Create a command for one board, or a bulk job for many. */
export const POST: RequestHandler = async (event) => {
	const scope = authorize(event.locals, 'command');
	const parsed = body.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) error(400, parsed.error.issues[0]?.message ?? 'invalid request');
	const req = parsed.data;
	if (privilegedKinds.includes(req.kind) && !can(scope, 'manage_software')) error(403, 'Forbidden');

	const result = await createCommands(scope, {
		kind: req.kind,
		args:
			req.kind === 'agent_update' || req.kind === 'push_file' || req.kind === 'play_video'
				? { ...req.args, origin: event.url.origin }
				: req.args,
		target: req.target,
		name: req.name
	});
	await audit(event, 'command.create', auditTargetOf(req.target, result.jobId), {
		kind: req.kind,
		target: req.target,
		count: result.count
	});
	return json(result);
};

/** A bulk command points at its job; a single one at the board/room/group it was sent to. */
function auditTargetOf(target: JobTarget, jobId: string | null) {
	if (jobId) return { type: 'job', id: jobId };
	if (target.deviceIds?.length === 1) return { type: 'device', id: target.deviceIds[0] };
	if (target.roomIds?.length === 1) return { type: 'room', id: target.roomIds[0] };
	if (target.groupIds?.length === 1) return { type: 'group', id: target.groupIds[0] };
	if (target.schoolIds?.length === 1) return { type: 'school', id: target.schoolIds[0] };
	return undefined;
}
