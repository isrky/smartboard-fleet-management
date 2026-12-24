// A small route table for the mobile API. Every route names the permission it needs, so a handler
// cannot be reached without one; school-level checks happen in the handler, next to the row.
import type { Action, Scope } from './context';
import { UUID, type Input } from './http';

export type Ctx = {
	req: Request;
	url: URL;
	scope: Scope;
	ip: string | null;
	/** Path parameters by name. */
	p: Record<string, string>;
	/** The JSON body ({} when missing or invalid). */
	input: Input;
};

export type Handler = (c: Ctx) => unknown;
/** SAVE = PATCH, or POST from app versions that used it for updates. */
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'SAVE';

export type Route = {
	methods: string[];
	segments: string[];
	action: Action;
	handler: Handler;
	/** The handler reads the request body itself (uploads). */
	rawBody: boolean;
};

export function route(
	method: Method,
	path: string,
	action: Action,
	handler: Handler,
	opts: { rawBody?: boolean } = {}
): Route {
	return {
		methods: method === 'SAVE' ? ['PATCH', 'POST'] : [method],
		segments: path.split('/').filter(Boolean),
		action,
		handler,
		rawBody: opts.rawBody ?? false
	};
}

/**
 * `:id` style segments match uuids only, so a malformed id is a 404 instead of a database error.
 * `:text` style segments (`:~name`) match any single non-empty segment.
 */
function matchPath(segments: string[], path: string[]): Record<string, string> | null {
	if (segments.length !== path.length) return null;
	const params: Record<string, string> = {};
	for (const [i, segment] of segments.entries()) {
		if (segment.startsWith(':~')) params[segment.slice(2)] = path[i];
		else if (segment.startsWith(':')) {
			if (!UUID.test(path[i])) return null;
			params[segment.slice(1)] = path[i];
		} else if (segment !== path[i]) return null;
	}
	return params;
}

export function findRoute(routes: Route[], method: string, pathname: string) {
	let path: string[];
	try {
		path = pathname.split('/').filter(Boolean).map(decodeURIComponent);
	} catch {
		return null;
	}
	for (const r of routes) {
		if (!r.methods.includes(method)) continue;
		const params = matchPath(r.segments, path);
		if (params) return { route: r, params };
	}
	return null;
}
