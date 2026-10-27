# Tebeşir Mobile (experimental)

Two native clients for the Tebeşir console — **Android (Kotlin + Jetpack Compose)** and
**iOS (SwiftUI)** — plus a small bearer-token API that lets them talk to the same database and
better-auth sessions as the web app. Remote desktop and terminal are native too: the apps speak
RFB and the PTY framing directly over the gateway tunnel, with no WebView.

> This directory is intentionally outside the production app. Nothing in `src/`, `gateway/` or
> `agent/` is changed. Once the clients are accepted, they can be promoted into the main project.

## What is included

| Area                                                                  | Android | iOS |
| --------------------------------------------------------------------- | ------- | --- |
| Login / session / sign-out                                            | ✅      | ✅  |
| Overview, fleet health, versions                                      | ✅      | ✅  |
| Boards (search, status, live telemetry)                               | ✅      | ✅  |
| Board detail (charts, software, commands, events)                     | ✅      | ✅  |
| Board actions (rename, room, groups, notes, ETA, revoke, cancel, ack) | ✅      | ✅  |
| Alerts (active/history, acknowledge, delete)                          | ✅      | ✅  |
| Alert rules + notification channels                                   | ✅      | ✅  |
| Automations (create/edit/run/delete)                                  | ✅      | ✅  |
| Power schedules (weekly grid, holidays, effective schedule)           | ✅      | ✅  |
| Jobs (detail, retry failed, cancel pending)                           | ✅      | ✅  |
| Schools, rooms, groups, board assignment                              | ✅      | ✅  |
| Software (updates, versions, inventory, policies)                     | ✅      | ✅  |
| Scripts (create/edit/delete, signed preview, seed examples)           | ✅      | ✅  |
| Enrollment tokens + install command                                   | ✅      | ✅  |
| Settings (profile, password, users, agent intervals, releases)        | ✅      | ✅  |
| Audit log                                                             | ✅      | ✅  |
| Live updates over SSE                                                 | ✅      | ✅  |
| Remote desktop (native RFB 3.3/3.8)                                   | ✅      | ✅  |
| Terminal (native PTY + xterm-256)                                     | ✅      | ✅  |

The two clients deliberately use the **same palette** as the web console (`tebesir` and
`karatahta`), generated from `src/routes/layout.css` by `mobile/scripts/theme.ts` into
`mobile/shared/theme.json`.

## Native remote desktop and terminal

Both platforms talk to the same gateway tunnel as the web console, but implement the client side
natively:

| Piece     | Android                                                                           | iOS                                                    |
| --------- | --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Transport | OkHttp WebSocket (`Sec-WebSocket-Protocol: binary`)                               | `URLSessionWebSocketTask`                              |
| RFB       | `remote/VncSession.kt` — 3.3/3.8, 32bpp true colour, Raw + CopyRect + DesktopSize | `VNCClient.swift` — same subset                        |
| Terminal  | `remote/TerminalSession.kt` + xterm parser (CSI/SGR/alternate screen/scrollback)  | `TerminalClient.swift` + Swift port of the same parser |
| Rendering | Compose `Canvas`                                                                  | SwiftUI `Canvas`                                       |
| Input     | touch → RFB pointer events; hidden text field → key events                        | `DragGesture` → RFB pointer; `TextField` → key events  |

### Design source: the web markup, not a new theme

Every screen is a port of the corresponding web page, not a Material/SwiftUI re-interpretation.
Both clients use the same page chrome and component language as `src/routes/(app)/**` and
`src/routes/login`: the shared primitives live in `WebUi.kt` / `WebUI.swift` (panel, section,
tab bar, status strip, flat button, toggle, select, alert, badge, gauge, notice, empty state,
key/value rows, table, search field, pager). The device page, remote desktop, terminal, login,
dashboard, boards, alerts, automation/schedules, schools, software, scripts, jobs, audit,
enrollment and settings all use them.

The device page is a port of `src/routes/(app)/devices/[id]/+page.svelte`:

- breadcrumb (`Tahtalar › okul › oda › tahta`), title with the pencil rename button and the
  `yer · okul` subtitle;
- the 2-column definition strip (`Durum`, `Son görülme`, `Oturumdaki öğretmen`, `Açık uyarı`,
  `Bekleyen komut`, `Güncelleme bekleyen`);
- the icon tab bar with the web's seven tabs: `Genel bakış`, `Yazılım`, `Komutlar`, `Olaylar`,
  `Uzak masaüstü`, `Terminal`, `Yönetim` — remote desktop and terminal are separate tabs, not an
  inner segmented control;
- the Overview panels: radial gauges, `Kaynak kullanımı` with `6 sa / 24 sa / 7 gün`, `Hızlı işlemler`,
  `Ekran görüntüsü` and `Kimlik ve donanım`.

Remote desktop and terminal reuse the web toolbar markup (bordered strip, status dot, daisy-style
badges, flat 32 dp buttons) and the web labels:

| Web console                                                                          | Android              | iOS                  |
| ------------------------------------------------------------------------------------ | -------------------- | -------------------- |
| `Bağlı değil` / `Bağlanıyor…` / `Bağlı` / `Oturum sona erdi` / `Bağlantı kurulamadı` | same                 | same                 |
| Quality `<select>`: `Otomatik / Hız / Dengeli / Kalite`                              | same                 | same                 |
| `Yalnızca izle`                                                                      | same                 | same                 |
| `Ctrl+Alt+Del`, `Tam ekran`, `Bağlantıyı kes`                                        | same icons and order | same icons and order |
| `Uzak bağlantıyı başlat` / `Yeniden bağlan`                                          | same                 | same                 |
| `Bağlandığınızda tahtada bir uyarı görünür; ayarlıysa öğretmenden onay istenir.`     | same                 | same                 |
| `Her oturum denetim kaydına yazılır (tahta …).`                                      | same                 | same                 |
| `root kabuğu`, `Terminali aç`, terminal notice                                       | same                 | same                 |
| 16:9 `border-4` screen with the chalk tray, 65vh dark terminal pane                  | same                 | same                 |

The custom key chips (`Ctrl`, `Esc`, `Tab`, arrows, `Ctrl+C/D/L`) were removed: the web terminal
does not show them either. Tapping the remote screen or the terminal pane focuses a hidden text
field and opens the platform keyboard, mirroring noVNC/xterm's textarea.

Colours come from the same tokens on all three surfaces: `base100`, `base200`, `base300`,
`baseContent`, `primary`, `secondary`, `accent`, `neutral`, `info`, `success`, `warning`, `error`
in both `tebesir` (light) and `karatahta` (dark). The terminal itself always uses the dark
chalkboard surface (`neutral` background, `#E9E8DF` foreground, 16/256/true-colour palette),
matching xterm on the web.

## Architecture

```
Android (Compose) ─┐
                   ├─ HTTP + SSE ─ mobile/server (Bun) ─ Postgres + LISTEN/NOTIFY ─ gateway/agent
iOS (SwiftUI) ─────┘                                │
                                                    └─ WebSocket tickets → gateway /tunnel → RFB / PTY
```

- `mobile/server/` — experimental API (`:8790`). It shares RBAC rules, school scoping, audit log,
  tickets and the gateway control channel with the web app.
- `mobile/android/` — Gradle project, app id `tr.edu.tebesir.mobile`.
- `mobile/ios/` — SwiftUI project generated with XcodeGen, bundle id `tr.edu.tebesir.mobile`.
- `mobile/scripts/compare.sh` — builds/launches both clients in the emulator and simulator and
  writes side-by-side screenshots.
- `mobile/scripts/mock-tunnel.ts` — dev-only RFB/PTY tunnel used to exercise the native transports
  without a real board (see below).
- `mobile/scripts/api-smoke.ts` — end-to-end API check against the running API.

## Prerequisites

- macOS with Xcode 16+, an iOS 17+ simulator.
- Android Studio SDK with an AVD (default script uses `Medium_Phone`).
- Bun, Postgres on `127.0.0.1:5434`, and the normal Tebeşir web/gateway processes.

## Run the mobile API

```sh
DATABASE_URL=postgres://arif@127.0.0.1:5434/local \
BETTER_AUTH_SECRET=dev-placeholder-secret-dev-placeholder \
WEB_ORIGIN=http://127.0.0.1:5173 \
GATEWAY_PUBLIC_URL=ws://127.0.0.1:8787 \
MOBILE_ORIGIN=http://127.0.0.1:8790 \
bun mobile/server/index.ts
```

The API listens on `http://127.0.0.1:8790`. Emulator uses `http://10.0.2.2:8790`, iOS simulator
uses `http://127.0.0.1:8790`. For a physical device, change `ApiConfig.BASE_URL` /
`APIClient.baseURL` to the Mac's LAN address.

Health check and smoke test:

```sh
curl http://127.0.0.1:8790/health
bun mobile/scripts/api-smoke.ts
```

Default demo login: `admin@okul.k12.tr` / `change-me-please` (override with `MOBILE_EMAIL` /
`MOBILE_PASSWORD`).

## Testing the native remote/terminal transports

A real board is required for a true RFB/PTY session (`agent/internal/tunnel` starts x11vnc and the
PTY). On a Mac without a board, run the mock tunnel and start the API with
`MOBILE_DEV_TUNNEL` — tickets then point at the mock instead of the gateway:

```sh
# terminal 1: mock RFB + PTY
bun mobile/scripts/mock-tunnel.ts            # ws://127.0.0.1:8899

# terminal 2: API with the override
MOBILE_DEV_TUNNEL=ws://127.0.0.1:8899 \
DATABASE_URL=postgres://arif@127.0.0.1:5434/local \
BETTER_AUTH_SECRET=dev-placeholder-secret-dev-placeholder \
WEB_ORIGIN=http://127.0.0.1:5173 \
GATEWAY_PUBLIC_URL=ws://127.0.0.1:8787 \
MOBILE_ORIGIN=http://127.0.0.1:8790 \
bun mobile/server/index.ts

# side-by-side screenshots (both clients auto-connect on the debug route)
MOBILE_DEV_TUNNEL=ws://127.0.0.1:8899 mobile/scripts/compare.sh --no-build --no-open
```

The mock streams a 1280×720 chalkboard scene with a pointer crosshair that follows RFB pointer
events, and a small shell that supports `help`, `ls`, `whoami`, `uname -a`, `colors` (16/256/true
colour), `top` (alternate screen), `clear` and `exit`. Large framebuffer updates are split into
bands because URLSession caps WebSocket messages at ~1 MB; x11vnc tiles its updates the same way.

## Build and run

### Android

```sh
cd mobile/android
ANDROID_HOME=$HOME/Library/Android/sdk \
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
  ./gradlew :app:assembleDebug

adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n tr.edu.tebesir.mobile/.MainActivity
```

### iOS

```sh
cd mobile/ios
xcodegen generate
xcodebuild -project TebesirMobile.xcodeproj -scheme TebesirMobile -configuration Debug \
  -destination "platform=iOS Simulator,name=Tebesir iPhone 16 Pro" \
  CODE_SIGNING_ALLOWED=NO build
```

## Side-by-side comparison on this Mac

```sh
mobile/scripts/compare.sh                 # all screens, builds both apps
mobile/scripts/compare.sh --no-build      # reuse the last build
mobile/scripts/compare.sh overview settings  # selected routes
```

The script:

1. starts the mobile API if needed and logs in,
2. boots the Android emulator and iOS simulator if needed,
3. installs both apps,
4. launches each client on the same debug route,
5. writes `mobile/compare/<route>-android.png`, `-ios.png`, `-compare.png`,
6. creates `mobile/compare/index.html` and opens it.

Useful environment variables: `COMPARE_WAIT`, `COMPARE_OUT`, `ANDROID_AVD`, `SIM_NAME`,
`IOS_UDID`, `TEBESIR_TOKEN`, `TEBESIR_EMAIL`, `TEBESIR_PASSWORD`, `MOBILE_DEV_TUNNEL`.

### Debug routes (simulator/emulator only)

Both apps accept a starting route without navigating by hand:

```sh
# Android
adb shell am start -n tr.edu.tebesir.mobile/.MainActivity \
  --es tebesir_token "$TOKEN" --es tebesir_route settings

# iOS
SIMCTL_CHILD_TEBESIR_TOKEN="$TOKEN" SIMCTL_CHILD_TEBESIR_ROUTE=settings \
  xcrun simctl launch --terminate-running-process "$UDID" tr.edu.tebesir.mobile
```

Supported routes: `overview`, `boards`, `alerts`, `alerts-rules`, `automation`,
`automation-schedules`, `enrollment`, `settings`, `software`, `schools`, `scripts`, `jobs`,
`audit`, `device/<uuid>`, `device/<uuid>/remote`, `device/<uuid>/terminal`, `school/<uuid>`,
`script/<uuid>`.

`device/<uuid>/remote` and `device/<uuid>/terminal` open the device with the **Uzak** tab selected,
hide the telemetry/chart blocks so the panel is visible immediately, and auto-connect. The normal
UI keeps the full device page and connects only when the user taps the button.

This token injection is compiled under `#if DEBUG` / `BuildConfig.DEBUG` in the mobile clients
and never ships in a release build.

## API surface

All routes require `Authorization: Bearer <session-token>` except login/health.

```
POST /api/v1/login
GET  /api/v1/me | /overview | /devices | /devices/:id?range=6h|24h|7d
GET  /api/v1/alerts?tab=active|history&severity= | /alerts/meta
POST /api/v1/alerts/ack | /alerts/delete
POST /api/v1/alerts/rules | PATCH/DELETE /alerts/rules/:id | POST /alerts/rules/:id/toggle
POST /api/v1/alerts/channels | PATCH/DELETE /alerts/channels/:id
GET  /api/v1/commands/options | POST /api/v1/commands
GET  /api/v1/jobs | /jobs/:id | POST /jobs/:id/retry|cancel
GET  /api/v1/automations | POST /automations | PATCH/DELETE /automations/:id
GET  /api/v1/automations/options | POST /automations/:id/run | POST /automations/:id/toggle
GET  /api/v1/schedules | POST /schedules | PATCH/DELETE /schedules/:id
GET  /api/v1/schedules/options | /schedules/effective?board= | POST /schedules/:id/toggle
GET  /api/v1/schools | POST /schools | GET/PATCH /schools/:id
POST /schools/:id/rooms | PATCH/DELETE /schools/:id/rooms/:roomId
POST /schools/:id/groups | PATCH/DELETE /schools/:id/groups/:groupId
POST /schools/:id/assign
GET  /api/v1/software | /software/options | /software/detail?tab=updates|versions|inventory|policies
POST /api/v1/software/policies | PATCH/DELETE /software/policies/:id | POST .../toggle
GET  /api/v1/scripts | /scripts/:id | POST /scripts | PATCH/DELETE /scripts/:id | POST /scripts/seed
GET  /api/v1/enrollment | POST /enrollment | POST /enrollment/:id/revoke
GET  /api/v1/settings | PATCH /settings/profile | POST /settings/password | PATCH /settings/agent
POST /api/v1/users | PATCH/DELETE /users/:id | POST /users/:id/reset-password | /users/:id/lock
GET  /api/v1/audit | /users
POST /api/v1/devices/:id/action   # rename|move|groups|notes|applyEta|revoke|cancel|ack
POST /api/v1/devices/:id/remote   # returns a gateway tunnel ticket (RFB)
POST /api/v1/devices/:id/terminal # returns a gateway tunnel ticket (PTY, cols/rows)
GET  /api/v1/stream               # Server-Sent Events
```

## Known limits

- **Real-board validation**: the native transports are verified end-to-end against the mock
  tunnel on both simulators/emulator; a real x11vnc/PTY session still needs a school board.
- **Quality tiers**: the web's experimental `rdQuality.ts` ladder is not reproduced; `Hız` maps
  to the same `1280x720` server-side scale, `Otomatik`/`Dengeli`/`Kalite` request the native board
  resolution.
- **Clipboard / text selection**: the web's noVNC clipboard panel and terminal text selection have
  no native equivalent yet. Typing goes through the hidden text field (noVNC/xterm behaviour); the
  custom key chips were intentionally removed because the web terminal does not show them either.
- **Web-only data/actions**: the experimental mobile API does not expose every field used by the
  web pages (overview trend points, bulk-selection actions, school alert/update counts, software
  below-target lists, script hashes/run dialog, global command tab, audit details/CSV export,
  per-token enrollment boards, release upload, permission matrix). Those sections are present but
  show the data the API provides; the rest stays in the web console.
- **Theme / locale switch**: the apps follow the system light/dark appearance; there is no in-app
  `tebesir`/`karatahta` selector and no TR/EN switch (the web console has both).
- Agent release upload needs a file picker; listing and update commands are native, uploading is
  still done from the web console.
- Notification-channel “send test” is kept in the web console; rules/channels can be created,
  edited and deleted natively.
- The API binds loopback by default; expose it only through a TLS reverse proxy if a physical
  device must connect.
- The demo Postgres lives in `/tmp`; after a reboot recreate it with the project's migration and
  seed commands.

## Validation

```sh
bun mobile/scripts/api-smoke.ts
mobile/scripts/compare.sh --no-build
```

For the native transports:

```sh
# Android: tap the terminal field and run a command
adb shell input tap 540 2127 && adb shell input text "colors" && adb shell input keyevent 66
# RFB pointer round-trip: tap inside the remote canvas; the mock crosshair moves
```

Last verified with 2 schools, 16 boards (12 online), 5 open alerts, 1 power schedule, the mock
RFB/PTY tunnel, and screenshots for `device/<uuid>/remote` + `device/<uuid>/terminal` on both
platforms in both `tebesir` (light) and `karatahta` (dark) appearances. The terminal surface itself
is always the dark chalkboard colour, exactly like xterm in the web console.
