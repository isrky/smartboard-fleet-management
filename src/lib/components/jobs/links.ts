// Typed link helpers so pages keep using `resolve()` (base path aware) with query strings.
import { resolve } from '$app/paths';
import type { ResolvedPathname } from '$app/types';

type Query = URLSearchParams | Record<string, string | number | null | undefined>;

/** Append (non-empty) query parameters to an already resolved pathname. */
export function withQuery(path: ResolvedPathname, query: Query): ResolvedPathname {
	const params = new URLSearchParams();
	const entries = query instanceof URLSearchParams ? [...query.entries()] : Object.entries(query);
	for (const [k, v] of entries) if (v != null && v !== '') params.set(k, String(v));
	const s = params.toString();
	// Adding a query string to a resolved pathname keeps it resolved.
	return (s ? `${path}?${s}` : path) as ResolvedPathname;
}

export function jobHref(id: string): ResolvedPathname {
	return resolve(`/jobs/${encodeURIComponent(id)}`);
}

/** Board detail page, owned by the devices area (`/devices/<id>`). */
export function boardHref(id: string): ResolvedPathname {
	return `${resolve('/devices')}/${encodeURIComponent(id)}` as ResolvedPathname;
}
