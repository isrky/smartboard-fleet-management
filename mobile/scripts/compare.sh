#!/usr/bin/env bash
# Build/install both experimental apps, drive them to the same screen and produce
# side-by-side screenshots on this Mac — no physical device required.
#
#   mobile/scripts/compare.sh                    # default route set, builds both apps
#   mobile/scripts/compare.sh --no-build         # reuse the last build
#   mobile/scripts/compare.sh overview settings  # only these routes
#   ROUTES="overview device/$ID" mobile/scripts/compare.sh
#
# Requires: bun API + Postgres + Xcode simulator + Android emulator/SDK.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MOBILE="$ROOT/mobile"
OUT="${COMPARE_OUT:-$MOBILE/compare}"
API="${MOBILE_API:-http://127.0.0.1:8790}"
WAIT="${COMPARE_WAIT:-6}"
BUILD=1
OPEN=1
ROUTES=()

for arg in "$@"; do
	case "$arg" in
		--no-build) BUILD=0 ;;
		--no-open) OPEN=0 ;;
		-h|--help)
			sed -n '2,12p' "$0"
			exit 0
			;;
		*) ROUTES+=("$arg") ;;
	esac
done

mkdir -p "$OUT"
say() { printf '\033[1;36m▸\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*" >&2; }

# ---------------------------------------------------------------------------
# API + token
# ---------------------------------------------------------------------------

if ! curl -sf "$API/health" >/dev/null 2>&1; then
	say "Mobil API kapalı, başlatılıyor"
	if ! pg_isready -h 127.0.0.1 -p 5434 >/dev/null 2>&1; then
		warn "Postgres 127.0.0.1:5434 üzerinde çalışmıyor. Önce veritabanını başlatın."
		exit 1
	fi
	if [[ -n "${MOBILE_DEV_TUNNEL:-}" ]] && ! lsof -iTCP:8899 -sTCP:LISTEN >/dev/null 2>&1; then
		say "Sahte tünel başlatılıyor (native RFB/PTY testi)"
		nohup bun "$MOBILE/scripts/mock-tunnel.ts" >"$OUT/mock-tunnel.log" 2>&1 &
	fi
	DATABASE_URL="${DATABASE_URL:-postgres://arif@127.0.0.1:5434/local}" \
	BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-dev-placeholder-secret-dev-placeholder}" \
	WEB_ORIGIN="${WEB_ORIGIN:-http://127.0.0.1:5173}" \
	GATEWAY_PUBLIC_URL="${GATEWAY_PUBLIC_URL:-ws://127.0.0.1:8787}" \
	MOBILE_ORIGIN="http://127.0.0.1:8790" \
	MOBILE_DEV_TUNNEL="${MOBILE_DEV_TUNNEL:-}" \
	nohup bun "$MOBILE/server/index.ts" >"$OUT/mobile-api.log" 2>&1 &
	for _ in $(seq 1 30); do
		curl -sf "$API/health" >/dev/null 2>&1 && break
		sleep 0.5
	done
	curl -sf "$API/health" >/dev/null || { warn "API başlatılamadı: $OUT/mobile-api.log"; exit 1; }
fi

TOKEN="${TEBESIR_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
	say "Giriş yapılıyor"
	LOGIN="$(curl -sf -X POST "$API/api/v1/login" -H 'content-type: application/json' \
		-d "{\"email\":\"${TEBESIR_EMAIL:-admin@okul.k12.tr}\",\"password\":\"${TEBESIR_PASSWORD:-change-me-please}\"}")"
	TOKEN="$(printf '%s' "$LOGIN" | jq -r '.token // empty')"
fi
if [[ -z "$TOKEN" ]]; then
	warn "Giriş başarısız. TEBESIR_TOKEN veya TEBESIR_EMAIL/TEBESIR_PASSWORD verin."
	exit 1
fi

AUTH="authorization: Bearer $TOKEN"
DEVICE_ID="$(curl -sf "$API/api/v1/devices" -H "$AUTH" | jq -r '.items[0].id // empty')"
SCHOOL_ID="$(curl -sf "$API/api/v1/schools" -H "$AUTH" | jq -r '.schools[0].id // empty')"

if [[ ${#ROUTES[@]} -eq 0 ]]; then
	ROUTES=(overview boards alerts alerts-rules automation automation-schedules enrollment settings software schools scripts jobs)
	[[ -n "$DEVICE_ID" ]] && ROUTES+=("device/$DEVICE_ID" "device/$DEVICE_ID/remote" "device/$DEVICE_ID/terminal")
	[[ -n "$SCHOOL_ID" ]] && ROUTES+=("school/$SCHOOL_ID")
fi

route_name() {
	case "$1" in
		device/*/remote) echo device-remote ;;
		device/*/terminal) echo device-terminal ;;
		device/*) echo device ;;
		school/*) echo school ;;
		*) echo "$1" | tr '/ ' '--' ;;
	esac
}

# ---------------------------------------------------------------------------
# Android
# ---------------------------------------------------------------------------

ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_HOME
ADB="$ANDROID_HOME/platform-tools/adb"
EMULATOR="$ANDROID_HOME/emulator/emulator"
AVD="${ANDROID_AVD:-Medium_Phone}"

if [[ -x "$ADB" ]]; then
	if ! "$ADB" devices | grep -q '^emulator-.*device'; then
		say "Android emülatörü başlatılıyor ($AVD)"
		nohup "$EMULATOR" -avd "$AVD" -no-snapshot -no-audio -gpu auto >"$OUT/emulator.log" 2>&1 &
	fi
	"$ADB" wait-for-device
	for _ in $(seq 1 120); do
		[[ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]] && break
		sleep 1
	done
	"$ADB" shell settings put global window_animation_scale 0 >/dev/null 2>&1 || true
	"$ADB" shell settings put global transition_animation_scale 0 >/dev/null 2>&1 || true
	"$ADB" shell settings put global animator_duration_scale 0 >/dev/null 2>&1 || true
else
	warn "Android SDK bulunamadı: $ANDROID_HOME"
fi

if [[ "$BUILD" == "1" ]]; then
	say "Android derleniyor"
	(
		cd "$MOBILE/android"
		JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}" \
			./gradlew :app:assembleDebug --no-daemon >"$OUT/build-android.log" 2>&1
	) || { tail -40 "$OUT/build-android.log" >&2; exit 1; }
fi

if [[ -x "$ADB" ]]; then
	say "Android uygulaması yükleniyor"
	"$ADB" install -r "$MOBILE/android/app/build/outputs/apk/debug/app-debug.apk" >/dev/null
fi

# ---------------------------------------------------------------------------
# iOS
# ---------------------------------------------------------------------------

if [[ "$(uname -s)" == "Darwin" ]]; then
	SIM_NAME="${SIM_NAME:-Tebesir iPhone 16 Pro}"
	UDID="${IOS_UDID:-}"
	if [[ -z "$UDID" ]]; then
		UDID="$(xcrun simctl list devices available | grep -F "$SIM_NAME" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')"
	fi
	if [[ -z "$UDID" ]]; then
		warn "iOS simülatörü bulunamadı: $SIM_NAME"
	else
		if ! xcrun simctl list devices | grep -F "$UDID" | grep -q Booted; then
			say "iOS simülatörü açılıyor"
			xcrun simctl boot "$UDID" >/dev/null 2>&1 || true
		fi
		open -a Simulator >/dev/null 2>&1 || true
		xcrun simctl bootstatus "$UDID" -b >/dev/null 2>&1 || true

		if [[ "$BUILD" == "1" ]]; then
			say "iOS derleniyor"
			(
				cd "$MOBILE/ios"
				xcodegen generate >/dev/null
				xcodebuild -project TebesirMobile.xcodeproj -scheme TebesirMobile -configuration Debug \
					-destination "platform=iOS Simulator,id=$UDID" CODE_SIGNING_ALLOWED=NO build \
					>"$OUT/build-ios.log" 2>&1
			) || { tail -50 "$OUT/build-ios.log" >&2; exit 1; }
		fi
		APP="$(find "$HOME/Library/Developer/Xcode/DerivedData"/TebesirMobile-*/Build/Products/Debug-iphonesimulator \
			-name 'TebesirMobile.app' -maxdepth 1 2>/dev/null | head -1)"
		if [[ -n "$APP" ]]; then
			say "iOS uygulaması yükleniyor"
			xcrun simctl install "$UDID" "$APP"
		else
			warn "TebesirMobile.app bulunamadı"
		fi
	fi
else
	warn "iOS yalnızca macOS'ta çalıştırılabilir"
fi

# ---------------------------------------------------------------------------
# Screenshot each route
# ---------------------------------------------------------------------------

for route in "${ROUTES[@]}"; do
	name="$(route_name "$route")"
	say "Karşılaştırılıyor: $route"

	if [[ -x "$ADB" ]] && "$ADB" devices | grep -q '^emulator-.*device'; then
		"$ADB" shell am force-stop tr.edu.tebesir.mobile >/dev/null 2>&1 || true
		"$ADB" shell am start -n tr.edu.tebesir.mobile/.MainActivity \
			--es tebesir_token "$TOKEN" --es tebesir_route "$route" >/dev/null
		sleep "$WAIT"
		"$ADB" exec-out screencap -p >"$OUT/$name-android.png"
	fi

	if [[ -n "${UDID:-}" ]]; then
		SIMCTL_CHILD_TEBESIR_TOKEN="$TOKEN" SIMCTL_CHILD_TEBESIR_ROUTE="$route" \
			xcrun simctl launch --terminate-running-process "$UDID" tr.edu.tebesir.mobile >/dev/null
		sleep "$WAIT"
		xcrun simctl io "$UDID" screenshot "$OUT/$name-ios.png" >/dev/null
	fi

	if [[ -f "$OUT/$name-android.png" && -f "$OUT/$name-ios.png" ]]; then
		xcrun swift "$MOBILE/scripts/combine.swift" \
			"$OUT/$name-android.png" "$OUT/$name-ios.png" "$OUT/$name-compare.png" Android iOS
		echo "  → $OUT/$name-compare.png"
	fi
done

# ---------------------------------------------------------------------------
# Human-friendly index
# ---------------------------------------------------------------------------

STAMP="$(date '+%Y-%m-%d %H:%M')"
{
	echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
	echo '<title>Tebeşir · mobil karşılaştırma</title>'
	echo '<style>'
	echo 'body{margin:0;padding:28px;background:#0b1411;color:#e9e8df;font:15px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif}'
	echo 'h1{font-size:22px;margin:0 0 4px}p{color:#9eb1aa;margin:0 0 24px}'
	echo '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(620px,1fr));gap:24px}'
	echo 'figure{margin:0;background:#16241f;padding:12px;border-radius:8px}'
	echo 'img{width:100%;display:block;border-radius:4px}figcaption{font-weight:600;padding:10px 2px 0}'
	echo '</style>'
	echo "<h1>Tebeşir · Android / iOS</h1><p>$STAMP · aynı veri, aynı ekran</p><div class=\"grid\">"
	for route in "${ROUTES[@]}"; do
		name="$(route_name "$route")"
		[[ -f "$OUT/$name-compare.png" ]] || continue
		echo "<figure><img src=\"$name-compare.png\" alt=\"$route\"><figcaption>$route</figcaption></figure>"
	done
	echo '</div>'
} >"$OUT/index.html"

say "Bitti: $OUT/index.html"
[[ "$OPEN" == "1" ]] && open "$OUT/index.html" >/dev/null 2>&1 || true
