# Mobile design port — rules for every screen

The native apps are a **port of the web console's markup**, not a separate theme. Colours alone are
not enough: same labels, same information order, same control types, same section titles.

Shared sources:

- Web pages: `src/routes/(app)/**/+page.svelte`, `src/routes/login/+page.svelte`
- Web components: `src/lib/components/**`
- Turkish copy: `messages/tr.json`
- Tokens: `mobile/shared/theme.json` → `Theme.kt` / `Theme.swift`
- Primitives: `mobile/android/.../ui/WebUi.kt`, `mobile/ios/Tebesir/WebUI.swift`

## Component mapping

| Web (daisyUI)                             | Android                   | iOS                       |
| ----------------------------------------- | ------------------------- | ------------------------- |
| `rounded-box border border-base-300`      | `WebPanel` / `WebSection` | `WebPanel` / `WebSection` |
| `tabs tabs-border` + icon                 | `WebTabBar`               | `WebTabBar`               |
| `grid … border-base-300` definition strip | `WebStatusStrip`          | `WebStatusStrip`          |
| `btn btn-sm` / `btn-primary`              | `WebButton`               | `WebButton`               |
| `toggle toggle-sm` + label                | `WebToggle`               | `WebToggle`               |
| `select select-sm`                        | `WebSelect`               | `WebSelect`               |
| `alert alert-soft`                        | `WebAlert`                | `WebAlert`                |
| `badge badge-ghost` / `badge-soft`        | `WebBadge`                | `WebBadge`                |
| `radial-progress` gauge                   | `WebGauge`                | `WebGauge`                |
| `text-xs text-base-content/70` notice     | `WebNotice`               | `WebNotice`               |
| empty state (`px-3 py-10 text-center`)    | `WebEmpty`                | `WebEmpty`                |
| `dl grid grid-cols-[9rem_1fr]`            | `WebKVRow`                | `WebKVRows`               |

| page grid (`lg:grid-cols-…`) | `WebColumns` | `WebColumns` |
| `aside` navigation (tablets) | `Sidebar` | `Sidebar` |

Rules:

- Panel/card background is `base100` with a 1 px `base300` border, radius 8. Do **not** use filled
  `base200` cards, `ElevatedCard`, `FilledTonalButton`, Material `TabRow`, `FilterChip` or
  `SegmentedButton` where the web uses plain tabs/buttons/selects.
- Button height 32, label 13, icon 14. Primary uses `primary`/`primaryContent`; normal uses
  `base200` + `base300` border; danger uses `error` tint.
- Section headers are 14 semibold with a bottom divider; body padding is 12 horizontal / 8 vertical.
- Counts, IDs, timestamps, versions and technical values are monospace and tabular.
- Muted text is `baseContent` at 70%; borders are `base300`.
- No invented microcopy. Take Turkish strings from `messages/tr.json` or the web page.
- Do not add extra controls that the web page does not have.
- Keep every existing API call, permission check, debug route and action working.

## Tablets

Android tablets (window from 600 × 480 dp) and iPads (regular width and height) get the web console's
layout instead of the phone's tab bar. Both apps use the same measures, in dp and points.

- **Navigation:** the web's sidebar with its groups and order. From a window width of 1100 it is 236
  wide with full labels; below that it is a narrow rail with an icon and a short label
  (`AppSection.shortLabel`). A section's first page has no top bar; a page opened from it does.
- **Lists with records:** boards and jobs open the record in a `SplitPane`, beside a 360 wide list when
  the content is at least 860 wide, otherwise on top of the list. Turning the tablet must not restart
  the page: a connected terminal or remote desktop stays connected.
- **Pages:** `WebColumns` puts panels side by side from its `minWidth` on. Below that they stack in
  the order of the source, so write them in the order the phone should show. The status strip, gauges,
  key-value rows and quick actions choose their number of columns by width.
- **Boards:** the list is the web's table where at least its small set of columns fits, else rows.

Layouts follow the width they are given, never the device model, so split screen and small tablets
need no code of their own. Check every page change on a phone, and on a tablet in both orientations.

## Web page → mobile file map

| Web page                         | Android                                         | iOS                                                |
| -------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| `login/+page.svelte`             | `ui/LoginScreen.kt`                             | `LoginView.swift`                                  |
| `(app)/+page.svelte` (dashboard) | `ui/OverviewScreen.kt`                          | `OverviewView.swift`                               |
| `(app)/devices/+page.svelte`     | `ui/BoardsScreen.kt`                            | `BoardsAlertsViews.swift` (`BoardsView`)           |
| `(app)/alerts/+page.svelte`      | `ui/AlertsScreen.kt`, `ui/AlertsAdminScreen.kt` | `AlertsAdminView.swift`, `BoardsAlertsViews.swift` |
| `(app)/automation/+page.svelte`  | `ui/AutomationAdminScreen.kt`                   | `AutomationAdminView.swift`                        |
| `(app)/schedules/+page.svelte`   | `ui/AutomationAdminScreen.kt` (power tab)       | `AutomationAdminView.swift` (power tab)            |
| `(app)/schools/+page.svelte`     | `ui/SchoolsAdminScreen.kt`                      | `SchoolAdminViews.swift`                           |
| `(app)/software/+page.svelte`    | `ui/SoftwareScreen.kt`                          | `SoftwareAdminView.swift`                          |
| `(app)/scripts/+page.svelte`     | `ui/ScriptEditorScreen.kt`, `ui/MoreScreens.kt` | `ScriptAdminViews.swift`                           |
| `(app)/jobs/+page.svelte`        | `ui/MoreScreens.kt`                             | `MoreViews.swift`                                  |
| `(app)/audit/+page.svelte`       | `ui/MoreScreens.kt`                             | `MoreViews.swift`                                  |
| `(app)/enrollment/+page.svelte`  | `ui/EnrollmentScreen.kt`                        | `EnrollmentView.swift`                             |
| `(app)/settings/+page.svelte`    | `ui/SettingsScreen.kt`                          | `SettingsView.swift`                               |
| shell / navigation               | `MainActivity.kt`                               | `App.swift` + `MoreViews.swift`                    |
| shell on tablets                 | `ui/Sidebar.kt`, `ui/AdaptiveLayout.kt`         | `TabletShell.swift`, `AdaptiveLayout.swift`        |

Device detail, remote desktop and terminal are already ported — do not regress them.

## Build gates

```sh
cd mobile/android
ANDROID_HOME=$HOME/Library/Android/sdk \
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
  ./gradlew :app:assembleDebug --no-daemon

cd mobile/ios
xcodegen generate
UDID=$(cat /tmp/tebesir-ios-udid)
xcodebuild -project TebesirMobile.xcodeproj -scheme TebesirMobile -configuration Debug \
  -destination "platform=iOS Simulator,id=$UDID" CODE_SIGNING_ALLOWED=NO build
```
