# Frontend conventions (Tebeşir console)

Read this before building or changing a page. Architecture overview: `protocol/PROTOCOL.md`, `src/lib/server/db/schema/fleet.ts`.

## Stack

SvelteKit 2 + Svelte 5 runes (`$props`, `$state`, `$derived`, `$effect`), TypeScript, Tailwind v4 + daisyUI 5 (themes in `src/routes/layout.css`), `@lucide/svelte` icons, Paraglide i18n (Turkish default, English), ApexCharts for charts, noVNC for remote desktop. Package manager: **bun**.

## Routing & data

- Authenticated pages live under `src/routes/(app)/`. The group layout (`(app)/+layout.server.ts`) provides `data.user`, `data.schools`, `data.selectedSchoolId` (top-bar school switcher; use it as the default school filter), `data.permissions` (`command, remote, enroll, manageSchool, manageSoftware, manageAlerts, manageUsers, audit`).
- Load data in `+page.server.ts`; mutate with **form actions** (`use:enhance`) or the JSON APIs below. Never trust the client for authorization.
- Authorization (always, in every load and action):
  ```ts
  import { authorize, can, schoolFilter } from '$lib/server/rbac';
  const scope = authorize(locals, 'view');            // or 'command' | 'manage_school' | ...
  db.select().from(device).where(and(..., schoolFilter(scope, device.schoolId)));
  authorize(locals, 'manage_school', row.schoolId);    // when acting on a specific school's row
  ```
- School switcher default: `selectedSchoolId(cookies, scope)` from `$lib/server/context`.
- Audit every mutation: `await audit(event, 'school.create', { type: 'school', id }, { name })` from `$lib/server/audit`.
- Tell the gateway about changes that affect agents: `control({ type: 'config', deviceIds? })` from `$lib/server/realtime` (power schedules, agent settings), `control({ type: 'disconnect', deviceId })` (revoke).
- DB: `import { db } from '$lib/server/db'` and tables from `$lib/server/db/schema`. **Do not change the schema**; if a page truly needs a schema change, stop and report it.

## Commands to boards

- Use `<CommandDialog bind:this={dlg} target={{ deviceIds }} count={n} onsent={...} />` then `dlg.open('reboot')`. It posts to `POST /api/commands` (single board → command; many → bulk job) and toasts the result. Target can also be `{ schoolIds }`, `{ roomIds }`, `{ groupIds }`.
- Command history lives in the `command` table; bulk operations in `job` (+ its commands).

## Live updates

```ts
import { live } from '$lib/realtime.svelte';
$effect(() => live.on((e) => { if (e.type === 'device.telemetry') ... }));
live.statusOf(deviceId, serverStatus) // effective online/offline
```

Event types: see `FleetEvent` in `src/lib/server/core/bus.ts`. Prefer patching local `$state` from events; call `invalidate('...')` sparingly (debounced) for aggregate views.

## Shared components (`src/lib/components/`)

`PageHeader` (title/subtitle/actions snippet), `DeviceStatus`, `CommandStatusBadge`, `SeverityBadge`, `BoardTile` (signature miniature smartboard — use for classroom/room grids), `CommandDialog`, `Toaster` (use `toasts.push(kind, text)` from `$lib/toast.svelte`). Formatting: `$lib/format` (`relativeTime`, `dateTime`, `number`, `percent`, `duration`). Enum labels: `$lib/labels` (`commandKindLabel`, `commandStatusLabel`, `severityLabel`, `roleLabel`, `label()`).
Page-specific components go in `src/lib/components/<area>/`.

## i18n

- Each area owns `messages/parts/<area>/tr.json` and `en.json` (flat JSON, `{param}` placeholders). Key prefix = area (`devices_…`). Common keys (nav, statuses, command kinds, `common_*`) are in `messages/parts/common/` — reuse them, don't edit them.
- `bun run i18n` merges parts and compiles Paraglide (the dev server does it automatically). Use `import { m } from '$lib/paraglide/messages'` → `m.devices_title()`.
- Never build message keys dynamically. Turkish copy must be natural Turkish for school IT staff (tahta, sınıf, okul, BT); English is secondary.

## Design (daisyUI Blueprint)

Shared direction (do not change): trend **Data-Dense Utilitarian UI**, usecases `dashboards and enterprise`, `applications and tools`, tags `dense`, `clean`. Themes `tebesir` (light, default) and `karatahta` (dark) — use semantic colors only, no `dark:` variants, no raw palette colors. `btn-sm`/`input-sm`/`select-sm` by default, tabular mono numerals (`font-mono tabular-nums`) for metrics/ids, 1px `border-base-300` rules over shadows, status = icon/label + color, never color alone. Primary color only for the page's single main action.

Originality evidence (pass verbatim to `daisyui_quality_inspector`):

- concept: "The console mirrors how school IT staff think about their estate — school → block → floor → classroom → board — with live state shown like chalk marks on a slate."
- domainAnchor: "Boards are identified by the classroom they hang in (9-A, Fizik Lab) and grouped by building block and floor, not by hostname or serial."
- signatureElement: "Each smartboard is drawn as a miniature 16:9 board with a chalk tray whose screen shows live state: lit when a teacher is using it, dark when idle, hatched when offline — always with a text label."
- compositionRule: "Every working page opens with one dense status strip of counts and then a single dominant table or classroom grid; no hero sections or decorative card grids, gridlines and tabular mono numerals carry the rhythm."

## Dev environment

- Postgres (TimescaleDB) runs via `docker compose up -d db` on **localhost:5434**. Never read `.env` (it contains secrets and points at a different DB); prefix commands with the dev env: `DATABASE_URL=postgres://root:mysecretpassword@localhost:5434/local BETTER_AUTH_SECRET=dev-secret-dev-secret-dev-secret-0000`.
- Seed: `bun run seed -- --email admin@fleet.local --password admin12345 --demo --sample-boards 24`.
- Checks: `bun run check` (svelte-check + gateway tsc), `bun run lint`, `bunx vitest run --project server`.
