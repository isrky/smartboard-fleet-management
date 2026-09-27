// Script library: form parsing and starter scripts (pure; unit-tested).

export const interpreters = ['bash', 'python3'] as const;
export type Interpreter = (typeof interpreters)[number];

/** Keep scripts well under the 16 MiB frame limit; real maintenance scripts are small. */
export const MAX_SCRIPT_BYTES = 256 * 1024;

export type ScriptInput = {
	name: string;
	description: string | null;
	interpreter: Interpreter;
	timeoutSec: number;
	body: string;
};

export type ScriptFormError =
	'name' | 'description' | 'interpreter' | 'timeout' | 'body' | 'body_size';

export type ScriptFormResult =
	{ ok: true; value: ScriptInput } | { ok: false; error: ScriptFormError };

/**
 * Browsers submit textarea values with CRLF line endings; bash on the board would then
 * choke on `\r`. Normalize to LF and make sure the file ends with a newline, so the
 * signed digest matches exactly what the agent executes.
 */
export function normalizeBody(body: string): string {
	const lf = body.replace(/\r\n?/g, '\n');
	return lf.endsWith('\n') ? lf : lf + '\n';
}

export function parseScriptForm(form: FormData): ScriptFormResult {
	const str = (k: string) => {
		const v = form.get(k);
		return typeof v === 'string' ? v : '';
	};
	const name = str('name').trim();
	if (name.length < 1 || name.length > 120) return { ok: false, error: 'name' };
	const description = str('description').trim();
	if (description.length > 1000) return { ok: false, error: 'description' };
	const interpreter = str('interpreter') as Interpreter;
	if (!interpreters.includes(interpreter)) return { ok: false, error: 'interpreter' };
	const timeoutSec = Number(str('timeoutSec'));
	if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 3600) {
		return { ok: false, error: 'timeout' };
	}
	const raw = str('body');
	if (!raw.trim()) return { ok: false, error: 'body' };
	const body = normalizeBody(raw);
	if (new TextEncoder().encode(body).length > MAX_SCRIPT_BYTES)
		return { ok: false, error: 'body_size' };
	return {
		ok: true,
		value: { name, description: description || null, interpreter, timeoutSec, body }
	};
}

/** Starter scripts offered when the library is empty. Written for Pardus ETAP (Debian, LightDM). */
export const starterScripts: ScriptInput[] = [
	{
		name: 'Tarayıcı önbelleklerini temizle',
		description:
			'Tüm öğretmen hesaplarında Firefox ve Chromium önbelleğini siler. Yer imleri, parolalar ve oturumlar korunur. Açık tarayıcıları etkilemez; bir sonraki açılışta önbellek yeniden oluşur.',
		interpreter: 'bash',
		timeoutSec: 300,
		body: `#!/bin/bash
# Clear browser caches (not profiles) for every local user under /home.
set -u
freed_before=$(df --output=avail -k /home | tail -1)
for home in /home/*/; do
  user=$(basename "$home")
  id "$user" >/dev/null 2>&1 || continue
  for dir in \\
    "$home.cache/mozilla/firefox" \\
    "$home.cache/chromium" \\
    "$home.cache/google-chrome"; do
    if [ -d "$dir" ]; then
      find "$dir" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
      echo "cleared: $dir"
    fi
  done
done
freed_after=$(df --output=avail -k /home | tail -1)
echo "freed: $(( (freed_after - freed_before) / 1024 )) MiB"
`
	},
	{
		name: 'Oturum yöneticisini (LightDM) yeniden başlat',
		description:
			'Donmuş giriş ekranını veya kilitlenmiş masaüstünü düzeltir. Açık oturum kapanır ve kaydedilmemiş çalışmalar kaybolur; ders saatinde çalıştırmayın.',
		interpreter: 'bash',
		timeoutSec: 60,
		body: `#!/bin/bash
# Restart the LightDM display manager (logs out the current session).
set -eu
if ! systemctl list-unit-files lightdm.service >/dev/null 2>&1; then
  echo "lightdm.service not found" >&2
  exit 1
fi
echo "active session(s):"
loginctl list-sessions --no-legend || true
systemctl restart lightdm.service
sleep 3
systemctl is-active lightdm.service
`
	},
	{
		name: '/home disk kullanım raporu',
		description:
			'Her kullanıcı klasörünün boyutunu büyükten küçüğe listeler ve /home bölümünün doluluğunu gösterir. Hiçbir dosyayı değiştirmez.',
		interpreter: 'python3',
		timeoutSec: 300,
		body: `#!/usr/bin/env python3
"""Report disk usage per user directory under /home (read-only)."""
import os
import shutil


def dir_size(path: str) -> int:
    total = 0
    for root, _dirs, files in os.walk(path, onerror=lambda e: None):
        for name in files:
            try:
                total += os.lstat(os.path.join(root, name)).st_size
            except OSError:
                pass
    return total


def human(n: float) -> str:
    for unit in ("B", "KiB", "MiB", "GiB"):
        if n < 1024:
            return f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TiB"


usage = shutil.disk_usage("/home")
print(f"/home: {human(usage.used)} used of {human(usage.total)} "
      f"({usage.used * 100 // usage.total}%), {human(usage.free)} free")
rows = []
for entry in os.scandir("/home"):
    if entry.is_dir(follow_symlinks=False):
        rows.append((dir_size(entry.path), entry.name))
for size, name in sorted(rows, reverse=True):
    print(f"{human(size):>12}  {name}")
`
	}
];
