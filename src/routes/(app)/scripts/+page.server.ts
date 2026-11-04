import { fail } from '@sveltejs/kit';
import { count } from 'drizzle-orm';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { script } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { targetOptions } from '$lib/server/software/queries';
import { starterScripts } from '$lib/server/software/script-form';
import { createScript, listScripts, signerFingerprint } from '$lib/server/software/scripts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const scope = authorize(locals, 'command');
	const [scripts, targets] = await Promise.all([
		listScripts(scope.schoolIds),
		targetOptions(scope)
	]);
	const isSuperadmin = scope.role === 'superadmin';
	return {
		// School scripts are manageable by that school's admins; shared (school-less) scripts
		// stay with superadmins.
		scripts: scripts.map((s) => ({
			...s,
			canEdit: isSuperadmin || (s.schoolId != null && scope.schoolIds?.includes(s.schoolId))
		})),
		targets,
		defaultSchoolId: selectedSchoolId(cookies, scope),
		fingerprint: signerFingerprint(),
		// Starter scripts go into the shared library, so only a superadmin seeds them.
		canSeed: isSuperadmin
	};
};

export const actions: Actions = {
	/** Adds the starter scripts, only while the library is still empty. */
	seedExamples: async (event) => {
		const scope = authorize(event.locals, 'manage_scripts');
		if (scope.role !== 'superadmin') return fail(403, { seedError: 'forbidden' as const });
		const [{ n }] = await db.select({ n: count() }).from(script);
		if (n > 0) return fail(409, { seedError: 'not_empty' as const });
		const created = [];
		for (const s of starterScripts) {
			const row = await createScript(s, scope.userId, null);
			created.push(row);
			await audit(
				event,
				'script.create',
				{ type: 'script', id: row.id },
				{
					name: s.name,
					version: row.version,
					sha256: row.sha256,
					source: 'examples'
				}
			);
		}
		return { seeded: created.length };
	}
};
