// Merge messages/parts/<area>/<locale>.json into messages/<locale>.json (what Paraglide reads).
// Areas are owned by different pages so they can be edited independently.
// CLI: bun scripts/i18n-merge.ts. Vite runs mergeMessages() itself (see vite.config.ts).
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', 'messages');
export const partsDir = join(root, 'parts');
const locales = ['tr', 'en'];

export function mergeMessages() {
	const areas = readdirSync(partsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
	const keysByLocale: Record<string, Set<string>> = {};
	for (const locale of locales) {
		const out: Record<string, string> = {
			$schema: 'https://inlang.com/schema/inlang-message-format'
		};
		const owner: Record<string, string> = {};
		for (const area of areas.map((a) => a.name).sort()) {
			let part: Record<string, string>;
			try {
				part = JSON.parse(readFileSync(join(partsDir, area, `${locale}.json`), 'utf8'));
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
				throw new Error(`messages/parts/${area}/${locale}.json: ${(err as Error).message}`, {
					cause: err
				});
			}
			for (const [key, value] of Object.entries(part)) {
				if (key === '$schema') continue;
				if (owner[key])
					throw new Error(`duplicate message key "${key}" in ${owner[key]} and ${area}`);
				owner[key] = area;
				out[key] = value;
			}
		}
		keysByLocale[locale] = new Set(Object.keys(out));
		const target = join(root, `${locale}.json`);
		const next = JSON.stringify(out, null, '\t') + '\n';
		let prev = '';
		try {
			prev = readFileSync(target, 'utf8');
		} catch {
			// first run
		}
		if (prev !== next) {
			writeFileSync(`${target}.tmp`, next);
			renameSync(`${target}.tmp`, target);
		}
	}
	const [base, ...rest] = locales;
	for (const l of rest) {
		const missing = [...keysByLocale[base]].filter((k) => !keysByLocale[l].has(k));
		if (missing.length) console.warn(`[i18n] ${l} is missing: ${missing.join(', ')}`);
	}
}

if (import.meta.main) mergeMessages();
