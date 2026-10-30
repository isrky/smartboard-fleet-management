// Fleet table filters <-> URL search params. Pure and shared by the server load, the
// ids endpoint and the browser, so a filtered view is always a shareable URL.

export const PAGE_SIZE = 50;

export const sortKeys = [
	'name',
	'status',
	'etap',
	'cpu',
	'mem',
	'disk',
	'temp',
	'updates',
	'lastSeen'
] as const;
export type SortKey = (typeof sortKeys)[number];

export const statusFilters = ['online', 'offline', 'revoked'] as const;
export type StatusFilter = (typeof statusFilters)[number];

export type DeviceFilters = {
	q: string;
	/** undefined = use the top-bar school; null = explicitly all schools */
	school: string | null | undefined;
	room: string | null;
	group: string | null;
	status: StatusFilter | null;
	etap: string | null;
	agent: string | null;
	updates: boolean;
	sort: SortKey;
	dir: 'asc' | 'desc';
	page: number;
};

export const defaultFilters: DeviceFilters = {
	q: '',
	school: undefined,
	room: null,
	group: null,
	status: null,
	etap: null,
	agent: null,
	updates: false,
	sort: 'status',
	dir: 'asc',
	page: 1
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrNull(v: string | null): string | null {
	return v && UUID.test(v) ? v.toLowerCase() : null;
}

function textOrNull(v: string | null, max = 64): string | null {
	const t = v?.trim();
	return t ? t.slice(0, max) : null;
}

export function parseFilters(params: URLSearchParams): DeviceFilters {
	const schoolRaw = params.get('school');
	const school =
		schoolRaw === null ? undefined : schoolRaw === 'all' ? null : uuidOrNull(schoolRaw);
	const status = params.get('status');
	const sort = params.get('sort');
	const page = Number.parseInt(params.get('page') ?? '', 10);
	return {
		q: (params.get('q') ?? '').trim().slice(0, 100),
		// An invalid school id falls back to the default rather than "all".
		school: school === null && schoolRaw !== 'all' ? undefined : school,
		room: uuidOrNull(params.get('room')),
		group: uuidOrNull(params.get('group')),
		status: statusFilters.includes(status as StatusFilter) ? (status as StatusFilter) : null,
		etap: textOrNull(params.get('etap')),
		agent: textOrNull(params.get('agent')),
		updates: params.get('updates') === '1',
		sort: sortKeys.includes(sort as SortKey) ? (sort as SortKey) : 'status',
		dir: params.get('dir') === 'desc' ? 'desc' : 'asc',
		page: Number.isFinite(page) && page > 0 ? Math.min(page, 10_000) : 1
	};
}

/** Serialise filters back to a query string, omitting defaults. */
export function filtersToSearch(f: DeviceFilters): string {
	const p = new URLSearchParams();
	if (f.q) p.set('q', f.q);
	if (f.school === null) p.set('school', 'all');
	else if (f.school) p.set('school', f.school);
	if (f.room) p.set('room', f.room);
	if (f.group) p.set('group', f.group);
	if (f.status) p.set('status', f.status);
	if (f.etap) p.set('etap', f.etap);
	if (f.agent) p.set('agent', f.agent);
	if (f.updates) p.set('updates', '1');
	if (f.sort !== 'status') p.set('sort', f.sort);
	if (f.dir !== 'asc') p.set('dir', f.dir);
	if (f.page > 1) p.set('page', String(f.page));
	return p.toString();
}

/** Apply a change; any change except paging resets to page 1. */
export function withFilters(f: DeviceFilters, patch: Partial<DeviceFilters>): DeviceFilters {
	const next = { ...f, ...patch };
	if (!('page' in patch)) next.page = 1;
	return next;
}

/** Clicking a header: same column flips direction, a new column starts ascending (metrics descending). */
export function toggleSort(f: DeviceFilters, key: SortKey): DeviceFilters {
	if (f.sort === key) return withFilters(f, { dir: f.dir === 'asc' ? 'desc' : 'asc' });
	const descFirst: SortKey[] = ['cpu', 'mem', 'disk', 'temp', 'updates', 'lastSeen'];
	return withFilters(f, { sort: key, dir: descFirst.includes(key) ? 'desc' : 'asc' });
}

/** Filters that narrow beyond the school (used for "clear filters" and the zero-result copy). */
export function activeFilterCount(f: DeviceFilters): number {
	return [f.q, f.room, f.group, f.status, f.etap, f.agent, f.updates || null].filter(Boolean)
		.length;
}

/**
 * When the only narrowing is a school, a bulk command can target `{ schoolIds }` directly
 * instead of resolving every matching id.
 */
export function schoolOnlyTarget(f: DeviceFilters, effectiveSchool: string | null): string | null {
	return activeFilterCount(f) === 0 && effectiveSchool ? effectiveSchool : null;
}

export function pageCount(total: number): number {
	return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** Compact page list with gaps, e.g. [1, '…', 4, 5, 6, '…', 12]. */
export function pageWindow(page: number, pages: number): (number | '…')[] {
	if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
	const out: (number | '…')[] = [1];
	const start = Math.max(2, page - 1);
	const end = Math.min(pages - 1, page + 1);
	if (start > 2) out.push('…');
	for (let i = start; i <= end; i++) out.push(i);
	if (end < pages - 1) out.push('…');
	out.push(pages);
	return out;
}
