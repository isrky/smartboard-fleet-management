# Tebeşir Mobile

Two native clients for the Tebeşir console — **Android (Kotlin + Jetpack Compose)** and
**iOS (SwiftUI)** — plus a small bearer-token API that lets them talk to the same database and
better-auth sessions as the web app. Remote desktop and terminal are native too: the apps speak
RFB and the PTY framing directly over the gateway tunnel, with no WebView.

The API does not repeat the console's rules. Permissions, form validation, commands, automations,
notifications, the audit log and pushed files come from `src/lib/server/core/` and its neighbours, which
the SvelteKit app uses too. That code must not import `$lib` or `$app` at run time: the API runs it
under plain Bun.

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

| Piece     | Android                                                            | iOS                                          |
| --------- | ------------------------------------------------------------------ | -------------------------------------------- |
| Transport | `remote/TunnelSocket.kt` (OkHttp)                                  | `TunnelSocket.swift` (`URLSession`)          |
| RFB       | `remote/VncClient.kt`: 3.3/3.8, true colour, Raw, CopyRect, resize | `VNCClient.swift`: the same subset           |
| Terminal  | `remote/TerminalClient.kt` + `remote/TerminalEmulator.kt`          | `TerminalClient.swift`                       |
| Rendering | Compose `Canvas`                                                   | SwiftUI `Canvas`                             |
| Input     | touch → RFB pointer; `ui/KeyInput.kt` → keys                       | touch → RFB pointer; `KeyInput.swift` → keys |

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

Phone keyboards have no `Esc`, `Tab`, `Ctrl` or arrows, so both screens show a row with those keys and
a button that opens the keyboard; the terminal's row also pastes. `Ctrl` applies to the next key.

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

- `mobile/server/` — JSON API (`:8790`). It shares RBAC rules, school scoping, audit log,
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
DATABASE_URL=postgres://root:mysecretpassword@127.0.0.1:5434/local \
BETTER_AUTH_SECRET=dev-placeholder-secret-dev-placeholder \
WEB_ORIGIN=http://127.0.0.1:5173 \
GATEWAY_PUBLIC_URL=ws://127.0.0.1:8787 \
MOBILE_ORIGIN=http://127.0.0.1:8790 \
bun mobile/server/index.ts
```

The API listens on `http://127.0.0.1:8790`. Emulator uses `http://10.0.2.2:8790`, iOS simulator
uses `http://127.0.0.1:8790`. For another server, tap **Sunucu** on the login screen; the choice is kept
on the device. Release builds accept only `https://`; debug builds also accept `http://`, for testing on
the local network.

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
DATABASE_URL=postgres://root:mysecretpassword@127.0.0.1:5434/local \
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
POST /api/v1/login | /logout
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
GET/POST/DELETE /api/v1/push | POST /push/test       # this session's device: token, choices, trial
POST /api/v1/devices/:id/pointer | POST/DELETE /pointer/:id | GET /pointer/:id/view?w=&h=&out=
```

`/pointer` is a mouse for clients that cannot open a WebSocket: this server holds the remote desktop
session (via `GATEWAY_INTERNAL_URL`), the client posts `{ events: [{ t: 'move', x, y }, …] }` and may ask
for the part of the screen around the pointer as a PNG. Sessions end after 45 seconds without a request.

Errors are `{ "error": "<Turkish text>", "code": "<stable code>" }`. Sign-in attempts are limited per
account and per client address; behind a proxy, set `ADDRESS_HEADER` (and `XFF_DEPTH`) as for the web
console, otherwise all clients share one address. Pushed files are stored in `UPLOAD_DIR`, which must be
the web console's directory, because the boards download them from there.

## Known limits

- **Real boards**: remote desktop and terminal are verified against the mock tunnel; a session with a
  real x11vnc/PTY still needs a school board.
- **Quality tiers**: `Hız` asks the board for `1280x720`; `Otomatik` starts at the native resolution and
  falls back to that when the connection is slow.
- **Clipboard**: the terminal pastes text; copying from it and the remote desktop's clipboard panel exist
  only on the web.
- **Web only**: agent release upload, CSV export of the audit log, the list of single commands under jobs,
  policy remediation details and live screen previews of boards.
- **Language and theme**: the apps are in Turkish and follow the phone's light/dark setting.
- **Push notifications**: iPhone and iPad only; Android needs a Firebase project.

## Push notifications

The gateway sends alerts to every signed-in iPhone/iPad that asked for them under Ayarlar → Profil →
Bildirimler, limited to the schools its user may see and independent of the rules' channels. Boards with
the same problem in one school share a notification. "Görüldü" on the notification acknowledges the alert;
an Apple Watch paired with the phone shows both.

The server needs a key: developer.apple.com → Certificates, Identifiers & Profiles → Keys → new key with
"Apple Push Notifications service". Put it into the server's `.env` as `APNS_KEY`, `APNS_KEY_ID` and
`APNS_TEAM_ID` (see `.env.example`), then recreate `gateway` and `mobile-api`. Without a key everything
else works and the app says that none is set.

## Validation

```sh
bun run check                        # includes the API's types
DATABASE_URL=… bun run test:mobile   # API tests; the database must be migrated
bun mobile/scripts/api-smoke.ts      # against a running API
mobile/scripts/compare.sh --no-build
```

`deploy.yml` runs the first two for every change, `mobile.yml` builds both apps.
