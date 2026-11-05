// POSIX sh installers served to boards (`wget -qO- <origin>/i/<code> | sudo sh`) and
// saved onto USB sticks as kur.sh. Pure string builders so they can be unit-tested.

/** Single-quote a value for sh. */
function q(v: string): string {
	return `'${v.replace(/'/g, `'\\''`)}'`;
}

/**
 * Installs the agent and enrolls the board with `token`. Uses an etap-agent*.deb next to
 * the script when there is one (USB kit), otherwise downloads the latest release. Safe to
 * re-run: an already enrolled board is left alone unless FORCE=1.
 */
export function renderInstallScript({ origin, token }: { origin: string; token: string }) {
	const base = origin.replace(/\/$/, '');
	return `#!/bin/sh
# Tebeşir board installer. Run as root:  sudo sh kur.sh   (or: wget -qO- ${base}/i/CODE | sudo sh)
# Wrapped in main() so a truncated download never runs half a script.
set -u

SERVER=${q(base)}
TOKEN=${q(token)}

say() { printf '%s\\n' "$*"; }
die() { printf '\\n  ✘ %s\\n\\n' "$*" >&2; exit 1; }

main() {
	[ "$(id -u)" = 0 ] || die "Root gerekli / needs root: başına sudo ekleyin / prefix with sudo"

	status=$(etap-agent status 2>/dev/null || true)
	if command -v etap-agent >/dev/null 2>&1 && printf '%s\n' "$status" | grep -Eq '^enrolled: +yes'; then
		# A board revoked on the server still looks enrolled locally and its agent keeps
		# retrying the dead token. A new code should repair that without manual FORCE.
		if [ "\${FORCE:-0}" = 1 ] || printf '%s\n' "$status" | grep -qi 'revoked'; then
			force=--force
		else
			say "Bu tahta zaten kayıtlı / already enrolled."
			say "Yeniden kaydetmek için / to re-enroll:  sudo FORCE=1 sh kur.sh   (ya da / or  ... | sudo FORCE=1 sh)"
			printf '%s\n' "$status"
			exit 0
		fi
	else
		force=
	fi

	deb=
	if [ -f "$0" ]; then
		deb=$(ls "$(dirname -- "$0")"/etap-agent*.deb 2>/dev/null | sort -V | tail -n 1)
	fi
	if [ -n "$deb" ]; then
		say "→ Paket / package: $deb"
	else
		deb=/tmp/etap-agent.deb
		say "→ İndiriliyor / downloading agent from $SERVER"
		if command -v wget >/dev/null 2>&1; then
			wget -qO "$deb" "$SERVER/api/agent/releases/latest" </dev/null
		else
			curl -fsSLo "$deb" "$SERVER/api/agent/releases/latest" </dev/null
		fi || die "İndirme başarısız / download failed ($SERVER)"
	fi

	say "→ Kuruluyor / installing"
	DEBIAN_FRONTEND=noninteractive apt-get install -y "$deb" </dev/null >/dev/null ||
		die "Paket kurulamadı / package install failed (apt-get install $deb)"

	say "→ Kaydediliyor / enrolling"
	# shellcheck disable=SC2086
	etap-agent enroll --server "$SERVER" --token "$TOKEN" $force </dev/null ||
		die "Kayıt başarısız / enrollment failed. Kod geçerli mi? / Is the code still valid?"

	say "→ Sunucuya bağlanıyor / connecting"
	i=0
	while [ $i -lt 30 ]; do
		if etap-agent status 2>/dev/null | grep -Eq '^connected: +true'; then
			printf '\\n  ✔ %s kaydedildi ve bağlandı / enrolled and connected\\n\\n' "$(hostname)"
			exit 0
		fi
		i=$((i + 1))
		sleep 1
	done
	printf '\\n  ✔ %s kaydedildi / enrolled\\n' "$(hostname)"
	say "  ! Henüz bağlanmadı / not connected yet. Kontrol / check:  journalctl -u etap-agent -n 50"
	say ""
}

main "$@"
`;
}

/** Served for unknown, used-up, revoked or expired codes: fail loudly instead of silently. */
export function renderInvalidScript() {
	return `#!/bin/sh
printf '\\n  ✘ Kayıt kodu geçersiz, süresi dolmuş ya da kullanım hakkı bitmiş.\\n' >&2
printf '    Enrollment code is invalid, expired or used up. Create a new one on the Enrollment page.\\n\\n' >&2
exit 1
`;
}
