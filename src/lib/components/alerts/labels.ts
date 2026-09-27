// Translated labels for alert/schedule enums (no dynamic message keys).
import { m } from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { AlertKind } from './rule-kinds';
import type { HolidayId } from './schedule';

export const kindLabel: Record<AlertKind, () => string> = {
	offline: m.alerts_kind_offline,
	cpu_high: m.alerts_kind_cpu_high,
	mem_high: m.alerts_kind_mem_high,
	disk_high: m.alerts_kind_disk_high,
	temp_high: m.alerts_kind_temp_high,
	updates_pending: m.alerts_kind_updates_pending,
	forbidden_package: m.alerts_kind_forbidden_package
};

export const unitLabel: Record<'minutes' | 'percent' | 'celsius' | 'count', () => string> = {
	minutes: m.alerts_unit_minutes,
	percent: m.alerts_unit_percent,
	celsius: m.alerts_unit_celsius,
	count: m.alerts_unit_count
};

export const channelKindLabel: Record<string, () => string> = {
	email: m.alerts_channel_kind_email,
	telegram: m.alerts_channel_kind_telegram,
	webhook: m.alerts_channel_kind_webhook
};

export const alertStatusLabel: Record<string, () => string> = {
	open: m.alerts_status_open,
	acknowledged: m.alerts_status_acknowledged,
	resolved: m.alerts_status_resolved
};

export const weekdayShort: Record<number, () => string> = {
	0: m.schedules_wd_short_0,
	1: m.schedules_wd_short_1,
	2: m.schedules_wd_short_2,
	3: m.schedules_wd_short_3,
	4: m.schedules_wd_short_4,
	5: m.schedules_wd_short_5,
	6: m.schedules_wd_short_6
};

export const weekdayLong: Record<number, () => string> = {
	0: m.schedules_wd_0,
	1: m.schedules_wd_1,
	2: m.schedules_wd_2,
	3: m.schedules_wd_3,
	4: m.schedules_wd_4,
	5: m.schedules_wd_5,
	6: m.schedules_wd_6
};

export const holidayLabel: Record<HolidayId, () => string> = {
	republic: m.schedules_holiday_republic,
	new_year: m.schedules_holiday_new_year,
	sovereignty: m.schedules_holiday_sovereignty,
	labour: m.schedules_holiday_labour,
	youth: m.schedules_holiday_youth,
	democracy: m.schedules_holiday_democracy,
	victory: m.schedules_holiday_victory
};

export const tierLabel: Record<'group' | 'school' | 'global', () => string> = {
	group: m.schedules_tier_group,
	school: m.schedules_tier_school,
	global: m.schedules_tier_global
};

/** "29 Eki Per" style date for an ISO day, rendered in UTC so it never shifts a day. */
export function isoDay(iso: string, withYear = false): string {
	return new Intl.DateTimeFormat(getLocale(), {
		day: 'numeric',
		month: 'short',
		weekday: 'short',
		year: withYear ? 'numeric' : undefined,
		timeZone: 'UTC'
	}).format(new Date(`${iso}T00:00:00Z`));
}
