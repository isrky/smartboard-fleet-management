// Capture presentation screenshots of the running console with Playwright.
//
//   nix develop -c bun run screenshots        # needs the dev server (and ideally gateway + fake-fleet)
//
// Env: BASE_URL (default http://localhost:5173), SHOT_EMAIL / SHOT_PASSWORD (default: seeded admin),
// DATABASE_URL (to look up ids of a live board, a school and a job for the detail pages).
// Output: docs/screenshots/<variant>/NN-name.png + docs/screenshots/README.md
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const EMAIL = process.env.SHOT_EMAIL ?? 'admin@fleet.local';
const PASSWORD = process.env.SHOT_PASSWORD ?? 'admin12345';
const OUT = join(import.meta.dirname, '..', 'docs', 'screenshots');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

// Pick realistic subjects for detail pages.
const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });
const [board] = await sql`
	select d.id from device d join room r on r.id = d.room_id
	where d.public_key is not null and d.status = 'online' and r.name = '9-A' limit 1`;
const [lise] = await sql`select id from school where code = '999999'`;
const [job] = await sql`select id from job order by created_at desc limit 1`;
const [script] = await sql`select id from script order by name limit 1`;
await sql.end();
if (!board || !lise) throw new Error('run `bun run demo:layout` and start the fake fleet first');

type Shot = { name: string; path: string; title: string };

const all: Shot[] = [
	{ name: 'login', path: '/login', title: 'Oturum açma ekranı' },
	{
		name: 'dashboard',
		path: '/',
		title: 'Genel bakış: filo durumu, dikkat gerektiren tahtalar, okul sağlığı, sürümler, eğilimler'
	},
	{
		name: 'devices',
		path: '/devices',
		title: 'Tahtalar: filtrelenebilir filo tablosu, canlı durum, toplu işlemler'
	},
	{
		name: 'device-overview',
		path: `/devices/${board.id}`,
		title: 'Tahta detayı: canlı göstergeler, donanım, metrik grafikleri, hızlı işlemler'
	},
	{
		name: 'device-software',
		path: `/devices/${board.id}?tab=software`,
		title: 'Tahta detayı: kurulu ve güncellenebilir paketler'
	},
	{
		name: 'device-commands',
		path: `/devices/${board.id}?tab=commands`,
		title: 'Tahta detayı: komut geçmişi'
	},
	{
		name: 'device-events',
		path: `/devices/${board.id}?tab=events`,
		title: 'Tahta detayı: olaylar ve uyarılar'
	},
	{
		name: 'device-remote',
		path: `/devices/${board.id}?tab=remote`,
		title: 'Tahta detayı: uzak masaüstü'
	},
	{ name: 'schools', path: '/schools', title: 'Okullar listesi' },
	{
		name: 'school-building',
		path: `/schools/${lise.id}`,
		title: 'Okul binası görünümü: blok / kat / sınıf ızgarası, her tahta minyatür olarak'
	},
	{ name: 'jobs', path: '/jobs', title: 'Toplu işler ve ilerleme' },
	...(job
		? [
				{
					name: 'job-detail',
					path: `/jobs/${job.id}`,
					title: 'Toplu iş detayı: tahta bazında durum'
				}
			]
		: []),
	{
		name: 'software-updates',
		path: '/software?tab=updates',
		title: 'Yazılım: bekleyen güncellemeler'
	},
	{
		name: 'software-versions',
		path: '/software?tab=versions',
		title: 'Yazılım: ETAP ve ajan sürüm dağılımı'
	},
	{
		name: 'software-inventory',
		path: '/software?tab=inventory',
		title: 'Yazılım: filo genelinde paket envanteri'
	},
	{
		name: 'software-policies',
		path: '/software?tab=policies',
		title: 'Yazılım: paket politikaları ve uyumluluk'
	},
	{ name: 'scripts', path: '/scripts', title: 'İmzalı betik kütüphanesi' },
	...(script
		? [{ name: 'script-editor', path: `/scripts/${script.id}`, title: 'Betik düzenleyici' }]
		: []),
	{ name: 'alerts', path: '/alerts', title: 'Uyarılar: etkin uyarılar' },
	{ name: 'alert-rules', path: '/alerts?tab=rules', title: 'Uyarılar: kurallar' },
	{ name: 'alert-channels', path: '/alerts?tab=channels', title: 'Uyarılar: bildirim kanalları' },
	{ name: 'schedules', path: '/schedules', title: 'Güç takvimleri' },
	{
		name: 'enrollment',
		path: '/enrollment',
		title: 'Tahta ekleme: kayıt anahtarı ve kurulum komutu'
	},
	{ name: 'audit', path: '/audit', title: 'Denetim kaydı' },
	{ name: 'settings-users', path: '/settings?tab=users', title: 'Ayarlar: kullanıcılar ve roller' },
	{ name: 'settings-agent', path: '/settings?tab=agent', title: 'Ayarlar: ajan ayarları' },
	{ name: 'settings-releases', path: '/settings?tab=releases', title: 'Ayarlar: ajan sürümleri' }
];
const pick = (...names: string[]) => all.filter((s) => names.includes(s.name));

const variants: {
	dir: string;
	label: string;
	locale: 'tr' | 'en';
	theme: 'tebesir' | 'karatahta';
	mobile?: boolean;
	shots: Shot[];
}[] = [
	{
		dir: 'tr-light',
		label: 'Türkçe, açık tema (tebeşir)',
		locale: 'tr',
		theme: 'tebesir',
		shots: all
	},
	{
		dir: 'tr-dark',
		label: 'Türkçe, koyu tema (karatahta)',
		locale: 'tr',
		theme: 'karatahta',
		shots: pick(
			'login',
			'dashboard',
			'devices',
			'device-overview',
			'school-building',
			'alerts',
			'job-detail'
		)
	},
	{
		dir: 'en-light',
		label: 'English UI',
		locale: 'en',
		theme: 'tebesir',
		shots: pick(
			'login',
			'dashboard',
			'devices',
			'device-overview',
			'school-building',
			'alerts',
			'job-detail'
		)
	},
	{
		dir: 'mobile',
		label: 'Mobil (390 px)',
		locale: 'tr',
		theme: 'tebesir',
		mobile: true,
		shots: pick('login', 'dashboard', 'devices', 'school-building')
	}
];

async function newContext(browser: Browser, v: (typeof variants)[number]): Promise<BrowserContext> {
	const ctx = await browser.newContext({
		viewport: v.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
		deviceScaleFactor: 2,
		isMobile: v.mobile,
		hasTouch: v.mobile,
		locale: v.locale === 'tr' ? 'tr-TR' : 'en-US',
		timezoneId: 'Europe/Istanbul'
	});
	const url = new URL(BASE);
	await ctx.addCookies([
		{ name: 'PARAGLIDE_LOCALE', value: v.locale, domain: url.hostname, path: '/' },
		{ name: 'theme', value: v.theme, domain: url.hostname, path: '/' }
	]);
	return ctx;
}

/** Sign in once through the real form; the session cookie is reused by every variant. */
async function sessionCookies(browser: Browser) {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await page.goto(`${BASE}/login`);
	await page.fill('#login-email', EMAIL);
	await page.fill('#login-password', PASSWORD);
	await page.click('form button.btn-primary');
	await page.waitForURL((u) => !u.pathname.startsWith('/login'), { waitUntil: 'commit' });
	const cookies = (await ctx.cookies()).filter((c) => c.name.includes('session'));
	await ctx.close();
	if (!cookies.length) throw new Error('login failed: no session cookie');
	return cookies;
}

rmSync(OUT, { recursive: true, force: true });
const browser = await chromium.launch();
const session = await sessionCookies(browser);
const index: string[] = [
	'# Tebeşir — ekran görüntüleri',
	'',
	'Generated by `scripts/screenshots.ts` against the demo data from `scripts/demo-layout.ts` with a simulated fleet (`agent/cmd/fake-fleet`).',
	''
];
let failures = 0;

for (const v of variants) {
	mkdirSync(join(OUT, v.dir), { recursive: true });
	index.push(`## ${v.label}`, '');
	const ctx = await newContext(browser, v);
	await ctx.addCookies(session);

	for (const [i, shot] of v.shots.entries()) {
		const file = `${String(i + 1).padStart(2, '0')}-${shot.name}.png`;
		// The login page redirects when signed in, so shoot it from a fresh cookie-less-session context.
		const page =
			shot.name === 'login' ? await (await newContext(browser, v)).newPage() : await ctx.newPage();
		try {
			await page.goto(BASE + shot.path, { waitUntil: 'load', timeout: 30_000 });
			await page.waitForTimeout(2500); // charts + live updates settle (SSE keeps the network busy)
			const path = join(OUT, v.dir, file);
			if (v.mobile) {
				// Phone shots: one screen, like a slide of the real device.
				await page.screenshot({ path });
			} else {
				// Grow the viewport to the page height instead of using fullPage, so the
				// sticky full-height sidebar spans the whole capture.
				const height = await page.evaluate(() => document.documentElement.scrollHeight);
				await page.setViewportSize({ width: 1440, height: Math.max(900, height) });
				await page.waitForTimeout(500);
				await page.screenshot({ path });
			}
			index.push(`- [${file}](${v.dir}/${file}) — ${shot.title}`);
			console.log(`✓ ${v.dir}/${file}`);
		} catch (err) {
			failures++;
			console.error(`✗ ${v.dir}/${file}: ${(err as Error).message}`);
		} finally {
			await page.close();
		}
	}
	index.push('');
	await ctx.close();
}

await browser.close();
writeFileSync(join(OUT, 'README.md'), index.join('\n'));
console.log(failures ? `${failures} screenshot(s) failed` : 'all screenshots captured');
process.exit(failures ? 1 : 0);
