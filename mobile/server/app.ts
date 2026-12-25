// The mobile API as a plain `Request → Response` function, without a listening socket, so tests
// can call it directly. `index.ts` serves it.
import { alertRoutes } from './alerts';
import { accountRoutes, login } from './account';
import { automationRoutes } from './automations';
import { can, sql, requireScope } from './context';
import { deviceRoutes } from './devices';
import { enrollmentRoutes } from './enrollment';
import { clientIp, CORS, HttpError, json, readBody } from './http';
import { jobRoutes } from './jobs';
import { messageFor } from './messages';
import { overviewRoutes } from './overview';
import { pointerRoutes } from './pointer';
import { pushRoutes } from './push';
import { findRoute, type Route } from './router';
import { schoolRoutes } from './schools';
import { softwareRoutes } from './software';
import { streamRoutes } from './stream';

/** JSON requests are small; only file uploads may use the server's full body limit. */
const MAX_JSON_BYTES = 2 * 1024 * 1024;

export const routes: Route[] = [
	...accountRoutes,
	...overviewRoutes,
	...deviceRoutes,
	...jobRoutes,
	...alertRoutes,
	...automationRoutes,
	...schoolRoutes,
	...softwareRoutes,
	...enrollmentRoutes,
	...pointerRoutes,
	...pushRoutes,
	...streamRoutes
];

function checkSize(req: Request) {
	if (Number(req.headers.get('content-length') ?? 0) > MAX_JSON_BYTES)
		throw new HttpError(413, 'body_too_large');
}

async function health(): Promise<Response> {
	// A process that lost its database cannot serve anything, so report it to the healthcheck.
	await sql`select 1`;
	return json({ ok: true });
}

async function dispatch(req: Request): Promise<Response> {
	const url = new URL(req.url);
	const path = url.pathname.replace(/\/+$/, '') || '/';
	if (path === '/health') return health();
	if (path === '/api/v1/login' && req.method === 'POST') {
		checkSize(req);
		return login(req, await readBody(req));
	}

	const scope = await requireScope(req);
	const found = findRoute(routes, req.method, path);
	if (!found) throw new HttpError(404, 'not_found');
	const { route, params } = found;
	if (!can(scope, route.action)) throw new HttpError(403, 'forbidden');
	const hasBody = req.method !== 'GET' && !route.rawBody;
	if (hasBody) checkSize(req);
	const result = await route.handler({
		req,
		url,
		scope,
		ip: clientIp(req),
		p: params,
		input: hasBody ? await readBody(req) : {}
	});
	return result instanceof Response ? result : json(result);
}

function errorResponse(err: unknown): Response {
	if (err instanceof HttpError) {
		return json(
			{ error: messageFor(err.status, err.code, err.detail), code: err.code },
			err.status,
			err.status === 429 && err.retryAfter ? { 'retry-after': String(err.retryAfter) } : {}
		);
	}
	console.error('mobile api error', err);
	return json({ error: messageFor(500, 'internal'), code: 'internal' }, 500);
}

export async function handle(req: Request): Promise<Response> {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
	try {
		return await dispatch(req);
	} catch (err) {
		return errorResponse(err);
	}
}
