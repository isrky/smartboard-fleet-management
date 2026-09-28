// Typed links for the devices area (kept out of filters.ts so that module stays framework-free).
import { resolve } from '$app/paths';
import { m } from '$lib/paraglide/messages';
import { filtersToSearch, type DeviceFilters } from './filters';

export const detailTabs = [
	'overview',
	'software',
	'commands',
	'events',
	'remote',
	'terminal',
	'admin'
] as const;
export type DetailTab = (typeof detailTabs)[number];

export function parseTab(v: string | null): DetailTab {
	return detailTabs.includes(v as DetailTab) ? (v as DetailTab) : 'overview';
}

export function devicesHref(f: DeviceFilters) {
	const search = filtersToSearch(f);
	return search ? resolve(`/devices?${search}`) : resolve('/devices');
}

export function deviceHref(
	id: string,
	tab: DetailTab = 'overview',
	extra: Record<string, string> = {}
) {
	const p = new URLSearchParams(extra);
	if (tab !== 'overview') p.set('tab', tab);
	const search = p.toString();
	return search ? resolve(`/devices/${id}?${search}`) : resolve(`/devices/${id}`);
}

/** "A Blok · Kat 2 · 9-A" — how staff locate a board. */
export function placeLabel(
	block: string | null,
	floor: number | null,
	roomName: string | null
): string {
	if (!roomName) return m.devices_no_room();
	const parts: string[] = [];
	if (block) parts.push(block);
	if (floor != null) parts.push(m.devices_floor({ n: floor }));
	parts.push(roomName);
	return parts.join(' · ');
}
