import { json } from '@sveltejs/kit';
import { asc, desc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { agentRelease, script } from '$lib/server/db/schema';
import { authorize, can } from '$lib/server/rbac';
import { privilegedKinds } from '$lib/server/commands';
import { commandKinds } from '$lib/protocol';
import type { RequestHandler } from './$types';

/** Data the command dialog needs: which kinds this user may send, scripts, releases. */
export const GET: RequestHandler = async ({ locals }) => {
	const scope = authorize(locals, 'command');
	const [scripts, releases] = await Promise.all([
		db
			.select({ id: script.id, name: script.name, version: script.version })
			.from(script)
			.orderBy(asc(script.name)),
		db
			.select({ version: agentRelease.version })
			.from(agentRelease)
			.orderBy(desc(agentRelease.uploadedAt))
	]);
	const kinds = commandKinds.filter(
		(k) =>
			k !== 'set_power_schedule' && (!privilegedKinds.includes(k) || can(scope, 'manage_software'))
	);
	return json({ kinds, scripts, releases });
};
