import { describe, expect, it } from 'vitest';
import { csvEscape, csvRow } from './csv';

describe('csvEscape', () => {
	it('leaves plain values alone', () => {
		expect(csvEscape('command.create')).toBe('command.create');
		expect(csvEscape(42)).toBe('42');
		expect(csvEscape(null)).toBe('');
		expect(csvEscape(undefined)).toBe('');
	});
	it('quotes commas, quotes and newlines', () => {
		expect(csvEscape('a,b')).toBe('"a,b"');
		expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
		expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
		expect(csvEscape(' padded ')).toBe('" padded "');
	});
	it('neutralises spreadsheet formulas', () => {
		expect(csvEscape('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
		expect(csvEscape('+90 555')).toBe("'+90 555");
		expect(csvEscape(-3)).toBe('-3');
	});
	it('formats dates as ISO', () => {
		expect(csvEscape(new Date('2026-09-27T08:00:00Z'))).toBe('2026-09-27T08:00:00.000Z');
	});
});

describe('csvRow', () => {
	it('joins with commas and ends with CRLF', () => {
		expect(csvRow(['a', 1, null, 'x,y'])).toBe('a,1,,"x,y"\r\n');
	});
});
