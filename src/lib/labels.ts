// Translated labels for enum-like values, so pages never build message keys dynamically.
import { m } from '$lib/paraglide/messages';
import type { CommandKind } from '$lib/protocol';

export const commandKindLabel: Record<CommandKind, () => string> = {
	reboot: m.cmd_kind_reboot,
	shutdown: m.cmd_kind_shutdown,
	lock_screen: m.cmd_kind_lock_screen,
	unlock_screen: m.cmd_kind_unlock_screen,
	touch_lock: m.cmd_kind_touch_lock,
	touch_unlock: m.cmd_kind_touch_unlock,
	message: m.cmd_kind_message,
	screenshot: m.cmd_kind_screenshot,
	set_volume: m.cmd_kind_set_volume,
	set_brightness: m.cmd_kind_set_brightness,
	apt_install: m.cmd_kind_apt_install,
	apt_remove: m.cmd_kind_apt_remove,
	apt_upgrade: m.cmd_kind_apt_upgrade,
	run_script: m.cmd_kind_run_script,
	collect_logs: m.cmd_kind_collect_logs,
	push_file: m.cmd_kind_push_file,
	play_video: m.cmd_kind_play_video,
	play_video_url: m.cmd_kind_play_video_url,
	wake_neighbor: m.cmd_kind_wake_neighbor,
	agent_update: m.cmd_kind_agent_update,
	set_power_schedule: m.cmd_kind_set_power_schedule
};

export const commandStatusLabel: Record<string, () => string> = {
	queued: m.cmd_status_queued,
	sent: m.cmd_status_sent,
	acked: m.cmd_status_acked,
	succeeded: m.cmd_status_succeeded,
	failed: m.cmd_status_failed,
	expired: m.cmd_status_expired,
	cancelled: m.cmd_status_cancelled
};

export const severityLabel: Record<string, () => string> = {
	info: m.severity_info,
	warning: m.severity_warning,
	critical: m.severity_critical
};

export const roleLabel: Record<string, () => string> = {
	superadmin: m.role_superadmin,
	school_admin: m.role_school_admin,
	technician: m.role_technician,
	viewer: m.role_viewer
};

export function label(map: Record<string, () => string>, key: string | null | undefined) {
	return key && map[key] ? map[key]() : (key ?? '—');
}
