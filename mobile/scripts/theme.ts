// Convert the two daisyUI themes in src/routes/layout.css from OKLCH to sRGB hex so the native
// apps can keep the exact palette. Writes mobile/shared/theme.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const css = readFileSync(new URL('../../src/routes/layout.css', import.meta.url), 'utf8');

function oklchToHex(l: number, c: number, hDeg: number): string {
	const h = (hDeg * Math.PI) / 180;
	const a = c * Math.cos(h);
	const b = c * Math.sin(h);

	const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
	const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
	const s_ = l - 0.0894841775 * a - 1.291485548 * b;
	const L = l_ ** 3;
	const M = m_ ** 3;
	const S = s_ ** 3;

	const lin = [
		4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
		-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
		-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S
	];
	const gamma = (v: number) => {
		const x = Math.min(1, Math.max(0, v));
		return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
	};
	return (
		'#' +
		lin
			.map((v) =>
				Math.round(gamma(v) * 255)
					.toString(16)
					.padStart(2, '0')
			)
			.join('')
			.toUpperCase()
	);
}

type Token = { name: string; hex: string };

function parseTheme(name: string): Record<string, string> {
	const block = css.split(`name: '${name}'`)[1]?.split('}')[0];
	if (!block) throw new Error(`theme ${name} not found`);
	const out: Record<string, string> = {};
	for (const m of block.matchAll(/--(color-[\w-]+):\s*oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)/g)) {
		out[m[1]] = oklchToHex(Number(m[2]) / 100, Number(m[3]), Number(m[4]));
	}
	return out;
}

const themes: Record<string, Token[]> = {};
for (const name of ['tebesir', 'karatahta']) {
	themes[name] = Object.entries(parseTheme(name)).map(([token, hex]) => ({
		name: token.replace(/^color-/, ''),
		hex
	}));
}

mkdirSync(new URL('../shared/', import.meta.url), { recursive: true });
writeFileSync(
	new URL('../shared/theme.json', import.meta.url),
	JSON.stringify({ generatedFrom: 'src/routes/layout.css', themes }, null, 2) + '\n'
);
console.log(JSON.stringify(themes, null, 2));
