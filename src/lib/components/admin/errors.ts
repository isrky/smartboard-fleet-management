import { m } from '$lib/paraglide/messages';

const settingsErrors: Record<string, () => string> = {
	invalid_name: m.settings_error_name,
	invalid_email: m.settings_error_email,
	email_taken: m.settings_error_email_taken,
	invalid_role: m.settings_error_role,
	invalid_password: m.settings_error_password,
	password_mismatch: m.settings_error_password_mismatch,
	wrong_password: m.settings_error_wrong_password,
	invalid_schools: m.settings_error_schools,
	invalid_locale: m.settings_error_locale,
	not_found: m.settings_error_not_found,
	last_superadmin: m.settings_error_last_superadmin,
	self_change: m.settings_error_self_change,
	invalid_heartbeat: m.settings_error_heartbeat,
	invalid_telemetry: m.settings_error_telemetry,
	invalid_inventory: m.settings_error_inventory,
	invalid_version: m.settings_error_version,
	version_exists: m.settings_error_version_exists,
	file_missing: m.settings_error_file_missing,
	file_too_large: m.settings_error_file_too_large,
	file_type: m.settings_error_file_type,
	duplicate_kind: m.settings_error_duplicate_kind,
	notes_too_long: m.settings_error_notes
};

export function settingsError(code: string | undefined): string {
	return code && settingsErrors[code] ? settingsErrors[code]() : m.settings_error_generic();
}

/** Human-readable random password for initial/reset passwords (shown once to the admin). */
export function generatePassword(length = 14): string {
	const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
	const bytes = crypto.getRandomValues(new Uint8Array(length));
	return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
