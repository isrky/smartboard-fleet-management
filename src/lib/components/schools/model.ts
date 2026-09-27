// Shared (client + server safe) types and helpers for the schools area.
import type { Component } from 'svelte';
import type { LucideProps } from '@lucide/svelte';
import { m } from '$lib/paraglide/messages';

export type CountItem = {
	label: string;
	value: number;
	icon: Component<LucideProps>;
	tone?: 'success' | 'warning' | 'error' | 'primary' | 'muted';
	detail?: string;
};

export type SchoolFields = {
	name: string;
	code: string | null;
	city: string | null;
	district: string | null;
	address: string | null;
	contactName: string | null;
	contactPhone: string | null;
};

export type RoomRow = { id: string; name: string; block: string | null; floor: number | null };

export type BoardRow = {
	id: string;
	name: string;
	hostname: string;
	roomId: string | null;
	status: 'online' | 'offline';
	screenOn: boolean | null;
	activeUser: string | null;
	upgradableCount: number;
	alerts: number;
};

export const groupColors = [
	'neutral',
	'primary',
	'secondary',
	'accent',
	'info',
	'success',
	'warning',
	'error'
] as const;
export type GroupColor = (typeof groupColors)[number];

export type GroupRow = { id: string; name: string; color: GroupColor; deviceIds: string[] };

export function asGroupColor(value: string | null | undefined): GroupColor {
	return groupColors.includes(value as GroupColor) ? (value as GroupColor) : 'neutral';
}

/** Static class names so Tailwind/daisyUI can see them. */
export const groupStatusClass: Record<GroupColor, string> = {
	neutral: 'status-neutral',
	primary: 'status-primary',
	secondary: 'status-secondary',
	accent: 'status-accent',
	info: 'status-info',
	success: 'status-success',
	warning: 'status-warning',
	error: 'status-error'
};

export const groupColorLabel: Record<GroupColor, () => string> = {
	neutral: m.schools_color_neutral,
	primary: m.schools_color_primary,
	secondary: m.schools_color_secondary,
	accent: m.schools_color_accent,
	info: m.schools_color_info,
	success: m.schools_color_success,
	warning: m.schools_color_warning,
	error: m.schools_color_error
};

/** Shape of `fail(...)` payloads returned by the schools form actions. */
export type ActionFailure = {
	errors?: Record<string, string>;
	message?: string;
	count?: number;
};

/** Translate a validation error code from the server into user-facing text. */
export function errorText(code: string | undefined): string | null {
	switch (code) {
		case undefined:
			return null;
		case 'required':
			return m.schools_err_required();
		case 'too_short':
			return m.schools_err_too_short();
		case 'too_long':
			return m.schools_err_too_long();
		case 'code_format':
			return m.schools_err_code_format();
		case 'code_taken':
			return m.schools_err_code_taken();
		case 'phone_format':
			return m.schools_err_phone_format();
		case 'floor_format':
			return m.schools_err_floor_format();
		case 'name_taken':
			return m.schools_err_name_taken();
		default:
			return m.schools_err_generic();
	}
}

/** Translate a top-level failure message code. */
export function failureText(code: string | undefined): string {
	switch (code) {
		case 'has_devices':
			return m.schools_err_has_devices();
		case 'not_found':
			return m.schools_err_not_found();
		case 'foreign_board':
			return m.schools_err_foreign_board();
		case 'no_selection':
			return m.schools_err_no_selection();
		default:
			return m.schools_err_generic();
	}
}

/** "3. kat" / "Zemin kat" / "Kat belirtilmemiş". */
export function floorLabel(floor: number | null): string {
	if (floor == null) return m.schools_floor_unknown();
	if (floor === 0) return m.schools_floor_ground();
	if (floor < 0) return m.schools_floor_basement({ n: -floor });
	return m.schools_floor_n({ n: floor });
}

export function blockLabel(block: string | null): string {
	return block ?? m.schools_block_unknown();
}

/** Natural sort for room names like 9-A, 10-B, Fizik Lab. */
export const naturalCompare = (a: string, b: string) =>
	a.localeCompare(b, 'tr', { numeric: true, sensitivity: 'base' });
