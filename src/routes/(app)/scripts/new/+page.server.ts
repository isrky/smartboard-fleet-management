import { asc, eq, inArray } from 'drizzle-orm';
import { fail, redirect } from '@sveltejs/kit';
import { audit } from '$lib/server/audit';
import { db } from '$lib/server/db';
import { school } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { parseScriptForm } from '$lib/server/software/script-form';
import { createScript, signerFingerprint } from '$lib/server/software/scripts';
import type { Actions, PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const load: PageServerLoad = async ({ locals }) => {
	const scope = authorize(locals, 'manage_scripts');
	const schools =
		scope.schoolIds === null
			? await db.select({ id: school.id, name: school.name }).from(school).orderBy(asc(school.name))
			: await db
					.select({ id: school.id, name: school.name })
					.from(school)
					.where(inArray(school.id, scope.schoolIds))
					.orderBy(asc(school.name));
	return {
		fingerprint: signerFingerprint(),
		schools,
		// Only a superadmin can publish a script shared by every school.
		allowGlobal: scope.schoolIds === null,
		defaultSchoolId: scope.schoolIds?.length === 1 ? scope.schoolIds[0] : (schools[0]?.id ?? '')
	};
};

export const actions: Actions = {
	save: async (event) => {
		const scope = authorize(event.locals, 'manage_scripts');
		const form = await event.request.formData();
		const parsed = parseScriptForm(form);
		if (!parsed.ok) return fail(400, { scriptError: parsed.error });

		// A school admin must pick one of their own schools; a single-school admin is
		// auto-assigned. A superadmin may leave it empty for a shared script.
		const requested = String(form.get('schoolId') ?? '').trim();
		let schoolId: string | null;
		if (scope.schoolIds === null) {
			if (requested) {
				if (!UUID.test(requested)) return fail(400, { scriptError: 'school' });
				const [exists] = await db
					.select({ id: school.id })
					.from(school)
					.where(eq(school.id, requested));
				if (!exists) return fail(400, { scriptError: 'school' });
			}
			schoolId = requested || null;
		} else {
			const chosen = requested || (scope.schoolIds.length === 1 ? scope.schoolIds[0] : '');
			if (!chosen || !scope.schoolIds.includes(chosen)) {
				return fail(400, { scriptError: 'school' });
			}
			schoolId = chosen;
		}
		const row = await createScript(parsed.value, scope.userId, schoolId);
		await audit(
			event,
			'script.create',
			{ type: 'script', id: row.id, schoolId },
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
