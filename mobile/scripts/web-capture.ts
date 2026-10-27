// Capture the real web console at a phone viewport so the native screens can be compared against
// the source of truth (not a re-imagined design).
//
//   bun mobile/scripts/web-capture.ts [deviceId]
//
// Writes mobile/compare/web-*.png (mobile 390x844 and desktop 1280x1000).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const OUT = join(import.meta.dirname, '..', 'compare');
mkdirSync(OUT, { recursive: true });

const deviceId =
	process.argv[2] ??
	process.env.DEVICE_ID ??
	'4eadf52d-4341-480d-bbcb-8aa2f5ccae4e';

const browser = await chromium.launch();
const phone = await browser.newContext({
	viewport: { width: 390, height: 844 },
	deviceScaleFactor: 2,
	isMobile: true,
	hasTouch: true,
	locale: 'tr-TR'
});
const page = await phone.newPage();
await page.goto(`${BASE}/login`);
await page.fill('input[type=email]', process.env.SHOT_EMAIL ?? 'admin@okul.k12.tr');
await page.fill('input[type=password]', process.env.SHOT_PASSWORD ?? 'change-me-please');
await page.keyboard.press('Enter');
await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 20_000 });

const tabs: [string, string][] = [
	['overview', ''],
	['software', '?tab=software'],
	['commands', '?tab=commands'],
	['events', '?tab=events'],
	['remote', '?tab=remote'],
	['terminal', '?tab=terminal'],
	['admin', '?tab=admin']
];

for (const [name, query] of tabs) {
	await page.goto(`${BASE}/devices/${deviceId}${query}`);
	await page.waitForTimeout(700);
	await page.screenshot({ path: join(OUT, `web-${name}.png`), fullPage: true });
}

await page.setViewportSize({ width: 1280, height: 1000 });
await page.goto(`${BASE}/devices/${deviceId}?tab=remote`);
await page.waitForTimeout(700);
await page.screenshot({ path: join(OUT, 'web-remote-desktop.png'), fullPage: true });

await browser.close();
console.log(`wrote web captures to ${OUT}`);
