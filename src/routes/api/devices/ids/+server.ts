import { json } from '@sveltejs/kit';
import { parseFilters } from '$lib/components/devices/filters';
import { selectedSchoolId } from '$lib/server/context';
import { effectiveSchool, fleetIds } from '$lib/server/devices/fleet';
import { authorize } from '$lib/server/rbac';
import type { RequestHandler } from './$types';

/**
 * Resolve the fleet list's filters (same query string as /devices) to every matching
 * board id, so "select all N matching filters" can target them in one bulk job.
 */
export const GET: RequestHandler = async ({ locals, cookies, url }) => {
	const scope = authorize(locals, 'command');
	const filters = parseFilters(url.searchParams);
	// `all=1` ignores the top-bar school selection so a fleet-wide file/video push covers
	// every school the user may command.
	const all = url.searchParams.get('all') === '1';
	const school = all ? null : effectiveSchool(filters, scope, selectedSchoolId(cookies, scope));
	const ids = await fleetIds(filters, scope, school);
	return json({ ids });
};
