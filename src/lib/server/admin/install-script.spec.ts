import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { renderInstallScript, renderInvalidScript } from './install-script';

const syntaxOk = (script: string) => execFileSync('sh', ['-n'], { input: script }).length === 0;

describe('install script', () => {
	const script = renderInstallScript({
		origin: 'https://tahta.example.org/',
		token: 'ABCD-EFGH-JKMN'
	});

	it('is valid sh with server and code baked in', () => {
		expect(syntaxOk(script)).toBe(true);
		expect(script).toContain("SERVER='https://tahta.example.org'");
		expect(script).toContain("TOKEN='ABCD-EFGH-JKMN'");
		expect(script.trimEnd().endsWith('main "$@"')).toBe(true);
	});

	it('quotes hostile values', () => {
		const s = renderInstallScript({ origin: "https://x'; rm -rf /; '", token: 'T' });
		expect(syntaxOk(s)).toBe(true);
		expect(s).toContain(`SERVER='https://x'\\''; rm -rf /; '\\'''`);
	});

	it('invalid-code script fails loudly', () => {
		expect(syntaxOk(renderInvalidScript())).toBe(true);
		expect(() => execFileSync('sh', { input: renderInvalidScript(), stdio: 'pipe' })).toThrow();
	});
});
