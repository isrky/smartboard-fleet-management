import { redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/environment';
import { getTextDirection } from '$lib/paraglide/runtime';
import { paraglideMiddleware } from '$lib/paraglide/server';
import { auth } from '$lib/server/auth';
import { startAutomationScheduler } from '$lib/server/automation/scheduler';
import { loadScope } from '$lib/server/rbac';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { themeFromCookie } from '$lib/theme';

/** Runs once when the server starts; schedule timers are not started during the build. */
export function init() {
	if (!building) startAutomationScheduler();
}

const handleBetterAuth: Handle = async ({ event, resolve }) => {
	const session = await auth.api.getSession({ headers: event.request.headers });

	if (session) {
		event.locals.session = session.session;
		event.locals.user = session.user;
		event.locals.scope = await loadScope(session.user);
	}

	return svelteKitHandler({ event, resolve, auth, building });
};

/** Everything except login, auth API, the board installer (/i/<code>) and the agent enrollment/download API needs a session. */
const PUBLIC = [
	/^\/login$/,
	/^\/i\/[^/]+$/,
	/^\/api\/auth\//,
	/^\/api\/enroll$/,
	/^\/api\/agent\//,
	/^\/health$/
];

const handleGuard: Handle = ({ event, resolve }) => {
	const path = event.url.pathname;
	if (!event.locals.user && !PUBLIC.some((re) => re.test(path))) {
		if (path.startsWith('/api/')) return new Response('Unauthorized', { status: 401 });
		redirect(303, `/login?next=${encodeURIComponent(path + event.url.search)}`);
	}
	return resolve(event);
};

const handleParaglide: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, ({ request, locale }) => {
		event.request = request;

		return resolve(event, {
			transformPageChunk: ({ html }) =>
				html
					.replace('%paraglide.lang%', locale)
					.replace('%paraglide.dir%', getTextDirection(locale))
		});
	});

/** An explicit theme choice is rendered into <html>; without one, the OS colour scheme decides. */
const handleTheme: Handle = ({ event, resolve }) => {
	const theme = themeFromCookie(event.cookies.get('theme'));
	const attr = theme === 'system' ? '' : `data-theme="${theme}"`;
	return resolve(event, { transformPageChunk: ({ html }) => html.replace('%theme.attr%', attr) });
};

export const handle: Handle = sequence(handleBetterAuth, handleGuard, handleParaglide, handleTheme);
