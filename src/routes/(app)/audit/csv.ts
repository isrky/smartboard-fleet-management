// Minimal RFC 4180 CSV encoding for the audit export.

export type CsvValue = string | number | boolean | Date | null | undefined;

/**
 * Quote a field when needed. Values that a spreadsheet would treat as a formula
 * (leading = + - @ tab CR) are prefixed with `'` to prevent CSV injection.
 */
export function csvEscape(value: CsvValue): string {
	if (value == null) return '';
	let s = value instanceof Date ? value.toISOString() : String(value);
	if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
	return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(values: CsvValue[]): string {
	return values.map(csvEscape).join(',') + '\r\n';
}
