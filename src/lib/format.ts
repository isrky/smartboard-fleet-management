import { m } from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';

export function relativeTime(value: Date | string | null | undefined, now = Date.now()): string {
	if (!value) return m.time_never();
	const diff = Math.max(0, now - new Date(value).getTime());
	const min = Math.floor(diff / 60_000);
	if (min < 1) return m.time_just_now();
	if (min < 60) return m.time_minutes_ago({ n: min });
	const h = Math.floor(min / 60);
	if (h < 48) return m.time_hours_ago({ n: h });
	return m.time_days_ago({ n: Math.floor(h / 24) });
}

export function dateTime(value: Date | string | null | undefined): string {
	if (!value) return '—';
	return new Intl.DateTimeFormat(getLocale(), {
		dateStyle: 'short',
		timeStyle: 'short'
	}).format(new Date(value));
}

export function number(value: number | null | undefined, digits = 0): string {
	if (value == null || Number.isNaN(value)) return '—';
	return new Intl.NumberFormat(getLocale(), {
		maximumFractionDigits: digits,
		minimumFractionDigits: digits
	}).format(value);
}

/** Locale-aware percent of a 0–100 value (Turkish writes %35, English 35%). */
export function percent(value: number | null | undefined): string {
	if (value == null || Number.isNaN(value)) return '—';
	return new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(
		value / 100
	);
}

export function duration(sec: number | null | undefined): string {
	if (sec == null) return '—';
	const d = Math.floor(sec / 86400);
	const h = Math.floor((sec % 86400) / 3600);
	const min = Math.floor((sec % 3600) / 60);
	const [ud, uh, um] = getLocale() === 'tr' ? ['g', 'sa', 'dk'] : ['d', 'h', 'm'];
	if (d) return `${d}${ud} ${h}${uh}`;
	if (h) return `${h}${uh} ${min}${um}`;
	return `${min}${um}`;
}
