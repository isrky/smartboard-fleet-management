import { fail, redirect } from '@sveltejs/kit';
import { audit } from '$lib/server/audit';
import { authorize } from '$lib/server/rbac';
import { parseScriptForm } from '$lib/server/software/script-form';
import { createScript, signerFingerprint } from '$lib/server/software/scripts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	authorize(locals, 'manage_scripts');
	return { fingerprint: signerFingerprint() };
};

export const actions: Actions = {
	save: async (event) => {
		const scope = authorize(event.locals, 'manage_scripts');
		const parsed = parseScriptForm(await event.request.formData());
		if (!parsed.ok) return fail(400, { scriptError: parsed.error });
		const row = await createScript(parsed.value, scope.userId);
		await audit(
			event,
			'script.create',
			{ type: 'script', id: row.id },
			{
				name: parsed.value.name,
				interpreter: parsed.value.interpreter,
				version: row.version,
				sha256: row.sha256
			}
		);
		redirect(303, `/scripts/${row.id}?saved=1`);
	}
};
