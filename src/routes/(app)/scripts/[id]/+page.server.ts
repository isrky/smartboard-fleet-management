import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { script } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { targetOptions } from '$lib/server/software/queries';
import { parseScriptForm } from '$lib/server/software/script-form';
import { getScript, signerFingerprint, updateScript } from '$lib/server/software/scripts';
import type { Actions, PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shared (school-less) scripts are visible to everyone; school scripts only to that school. */
function visible(scope: ReturnType<typeof authorize>, schoolId: string | null) {
	return scope.schoolIds === null || schoolId === null || scope.schoolIds.includes(schoolId);
}

function editable(scope: ReturnType<typeof authorize>, schoolId: string | null) {
	return (
		scope.role === 'superadmin' || (schoolId !== null && !!scope.schoolIds?.includes(schoolId))
	);
}

export const load: PageServerLoad = async ({ locals, params, cookies }) => {
	const scope = authorize(locals, 'command');
	if (!UUID.test(params.id)) error(404, 'Script not found');
	const [s, targets] = await Promise.all([getScript(params.id), targetOptions(scope)]);
	if (!s || !visible(scope, s.schoolId)) error(404, 'Script not found');
	const canEdit = editable(scope, s.schoolId);
	return {
		script: s,
		canEdit,
		schoolName: s.schoolName,
		targets,
		defaultSchoolId: selectedSchoolId(cookies, scope),
		fingerprint: signerFingerprint()
	};
};

export const actions: Actions = {
	save: async (event) => {
		const scope = authorize(event.locals, 'manage_scripts');
		if (!UUID.test(event.params.id)) error(404, 'Script not found');
		const existing = await getScript(event.params.id);
		if (!existing || !visible(scope, existing.schoolId)) error(404, 'Script not found');
		if (!editable(scope, existing.schoolId)) return fail(403, { scriptError: 'forbidden' });
		const parsed = parseScriptForm(await event.request.formData());
		if (!parsed.ok) return fail(400, { scriptError: parsed.error });
		const row = await updateScript(event.params.id, parsed.value, scope.userId);
		if (!row) error(404, 'Script not found');
		await audit(
			event,
			'script.update',
			{ type: 'script', id: row.id, schoolId: existing.schoolId },
			{
				name: parsed.value.name,
				interpreter: parsed.value.interpreter,
				timeoutSec: parsed.value.timeoutSec,
				version: row.version,
				sha256: row.sha256
			}
		);
		return { saved: row.version };
	},

	delete: async (event) => {
		const scope = authorize(event.locals, 'manage_scripts');
		if (!UUID.test(event.params.id)) error(404, 'Script not found');
		const existing = await getScript(event.params.id);
		if (!existing || !visible(scope, existing.schoolId)) error(404, 'Script not found');
		if (!editable(scope, existing.schoolId)) return fail(403, { scriptError: 'forbidden' });
		const [row] = await db
			.delete(script)
			.where(eq(script.id, event.params.id))
			.returning({ id: script.id, name: script.name, version: script.version });
		if (!row) error(404, 'Script not found');
		await audit(
			event,
			'script.delete',
			{ type: 'script', id: row.id, schoolId: existing.schoolId },
			{ name: row.name, version: row.version }
		);
		redirect(303, '/scripts');
	}
};
