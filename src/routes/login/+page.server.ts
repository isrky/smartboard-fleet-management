import { fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { schoolForUser } from '$lib/server/audit';
import { auth } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { auditLog } from '$lib/server/db/schema';
import { themeFromCookie } from '$lib/theme';
import type { Actions, PageServerLoad } from './$types';

/** Only allow same-site relative redirects after login. */
function safeNext(value: string | null): string {
	// Reject protocol-relative ('//evil') and backslash ('/\\evil' becomes 'https://evil') forms.
	return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
		? value
		: '/';
}

export const load: PageServerLoad = ({ locals, url, cookies }) => {
	if (locals.user) redirect(303, safeNext(url.searchParams.get('next')));
	return { theme: themeFromCookie(cookies.get('theme')) };
};

export const actions: Actions = {
	default: async ({ request, url, getClientAddress }) => {
		const form = await request.formData();
		const email = String(form.get('email') ?? '').trim();
		const password = String(form.get('password') ?? '');
		if (!email || password.length < 8) return fail(400, { email, error: 'invalid' as const });

		try {
			const res = await auth.api.signInEmail({ body: { email, password } });
			// getClientAddress() throws when ADDRESS_HEADER is set but absent; a missing audit IP
			// must not block an otherwise-successful login.
			let ip: string | undefined;
			try {
				ip = getClientAddress();
			} catch {
				ip = undefined;
			}
			await db.insert(auditLog).values({
				userId: res.user.id,
				userEmail: res.user.email,
				action: 'auth.login',
				schoolId: await schoolForUser(res.user.id),
				ip
			});
		} catch (err) {
			if (err instanceof APIError) return fail(400, { email, error: 'invalid' as const });
			console.error('login failed', err);
			return fail(500, { email, error: 'generic' as const });
		}
		redirect(303, safeNext(url.searchParams.get('next')));
	}
};
