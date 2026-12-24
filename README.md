# Tebeşir — smartboard fleet management

Central console for school IT teams to supervise, manage and troubleshoot interactive smartboards running **Pardus ETAP**. See live status of every board, act on one board or a whole school at once, keep software compliant, get alerted before a teacher complains, and view a board's screen remotely.

## Architecture

```
 Pardus ETAP board                      Server (docker compose)
 ┌─────────────────┐   wss /agent   ┌───────────────┐  LISTEN/NOTIFY  ┌─────────────┐
 │ etap-agent (Go) │ ─────────────▶ │ gateway (Bun) │ ◀─────────────▶ │  Postgres   │
 │  telemetry      │ ◀── commands ─ │ conn registry │                 │ (Timescale) │
 │  cmd executor   │   binary tun   │ ingest/alerts │                 └──────▲──────┘
 │  vnc bridge     │ ◀────────────▶ │ tunnel relay  │                        │
 └─────────────────┘                └──────▲────────┘                        │
                                           │ wss /tunnel (ticket)            │ drizzle
                      Browser ─────────────┘                    ┌────────────┴─────┐
                         └───── https / SSE /api/stream ──────▶ │ web (SvelteKit)  │
                                                                └──────────────────┘
```

| Part         | Where                                       | What it does                                                                                                                                                                                                                        |
| ------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**    | `agent/` (Go, `.deb` + systemd)             | Dials out to the gateway (works behind school NAT), reports telemetry/inventory/events, executes a closed catalog of commands, enforces power schedules offline, bridges VNC for remote desktop, self-updates with signed releases. |
| **Gateway**  | `gateway/` (Bun)                            | Owns all agent WebSockets: Ed25519 challenge–response auth, presence, batched metric ingest, command dispatch/redelivery/expiry, remote-desktop relay, alert engine + notifications (email/Telegram/webhook).                       |
| **Web**      | `src/` (SvelteKit)                          | Console UI (Turkish/English), RBAC, enrollment API, command/job creation, live updates to browsers via SSE.                                                                                                                         |
| **Protocol** | `protocol/PROTOCOL.md`, `src/lib/protocol/` | Wire format (zod), golden fixtures shared by TS and Go tests.                                                                                                                                                                       |
| **DB**       | `src/lib/server/db/schema/`                 | Drizzle schema; `device_metric` is a TimescaleDB hypertable (30-day retention).                                                                                                                                                     |

Web and gateway talk only through Postgres `NOTIFY` (`fleet_control` web→gateway, `fleet_events` gateway→web), so either can restart without affecting the other.

Security model: boards enroll with a limited-use token and generate their own Ed25519 key (no shared secret on the board); UI can only send catalog commands (no raw shell); scripts and agent updates are signed by the server key the agent pins at enrollment; remote desktop uses short-lived HMAC tickets, shows an on-screen indicator and is audited; every mutation lands in the audit log.

Roles: `superadmin` (province/district IT, all schools), `school_admin`, `technician` (commands, remote desktop, enrollment), `viewer`. Non-superadmins only see their assigned schools.

## Development

Requirements: bun, Docker, Go ≥ 1.22 + nfpm for the agent (`nix develop` / direnv provides them).

```sh
bun install
cp .env.example .env              # set BETTER_AUTH_SECRET; DATABASE_URL points at localhost:5434
bun run db:start                  # TimescaleDB on localhost:5434
bun run db:migrate                # apply the committed migrations
bun run seed -- --email admin@okul.k12.tr --password 'change-me-please' --demo --sample-boards 24
bun run dev                       # web console on http://localhost:5173
bun run dev:gateway               # gateway on ws://localhost:8787
```

`--demo` creates a demo school with rooms and prints an enrollment token. `--sample-boards N` inserts N non-connectable sample boards with history, handy for UI work (note: the gateway marks every board offline when it starts, since presence is owned by live connections).

Simulate a real fleet (enrolls and connects N fake agents that answer commands):

```sh
cd agent && go run ./cmd/fake-fleet -n 200 -server http://localhost:5173 -token <enrollment-token>
```

Checks:

```sh
bun run check                                  # svelte-check + gateway tsc
bun run lint
bunx vitest run --project server               # protocol, core, server logic
cd agent && go test ./...                      # agent, incl. protocol fixtures
```

### Frontend

UI conventions (auth helpers, i18n message parts, shared components, design direction) are in [`docs/frontend-conventions.md`](docs/frontend-conventions.md). Messages live in `messages/parts/<area>/{tr,en}.json` and are merged + compiled automatically by the dev server (`bun run i18n` does it manually).

## Installing the agent on a board

Create an enrollment code under **Tahta ekle / Add boards** (one code can cover a whole school, e.g. 100 uses), then on each board type:

```sh
wget -qO- https://<console>/i/ABCD-EFGH-JKMN | sudo sh
```

`/i/<code>` serves an installer with the code built in. The installer downloads the agent, installs it, enrolls the board and waits until it connects. Codes ignore case and dashes. An invalid or used-up code prints an error instead. While the code is on screen, the enrollment page lists boards as they arrive.

**USB kit** for slow networks: on the same page, download `kur.sh` and the `.deb` onto a stick, then run `sudo sh /media/*/*/kur.sh` on each board. The installer uses the `.deb` next to it instead of downloading.

Details and build instructions: [`agent/README.md`](agent/README.md).

### Agent releases from CI

`.github/workflows/agent.yml` tests and builds the agent (binary and `.deb`) whenever `agent/**` changes, then publishes both files to the console. The server signs them. They appear under **Settings → Agent releases**, and rollout stays manual.

- A push to `main` publishes a **CI build** named `<agent/VERSION>-ci.<run>.g<sha7>`. The console keeps the newest 20 CI builds plus any build a board still runs.
- Pushing the tag `agent-vX.Y.Z` publishes a **stable** release. X.Y.Z must match `agent/VERSION`. `…/releases/latest`, which the installer uses, always resolves to the newest stable release.
- Pull requests only test and build. Nothing is published.
- Setup:
  1. Generate a token with `openssl rand -hex 32`.
  2. Set it as `AGENT_RELEASE_TOKEN` in the server `.env`.
  3. Add the same value as the repository secret `AGENT_RELEASE_TOKEN`.
  4. Add the repository variable `TEBESIR_URL=https://<console>`.

## Production

The server only needs Docker; bun is not required on it.

```sh
cp .env.example .env
# set: ORIGIN=https://<console>  GATEWAY_PUBLIC_URL=wss://<console>
#      BETTER_AUTH_SECRET (openssl rand -base64 32), SIGNING_KEY_SEED (head -c32 /dev/urandom | base64)
#      POSTGRES_PASSWORD (also used for the internal DATABASE_URL)
#      TUNNEL_TOKEN (see "Cloudflare Tunnel" below)
docker compose --profile full --profile tunnel --profile mobile up -d --build
docker compose run --rm tools bun run seed -- --email <first-admin-email> --password '<strong password>'
```

- The `migrate` service applies the SQL migrations in `drizzle/` on every `up`. `web` and `gateway` start only after it succeeds, and the migration also sets up TimescaleDB.
- One-off commands run in the `tools` image, for example `docker compose run --rm tools bun run demo:layout`.
- Back up `.env`. If `SIGNING_KEY_SEED` changes, enrolled boards will reject signed scripts and agent updates.
- **Own reverse proxy instead of the tunnel:** leave out `--profile tunnel`. Then proxy `/agent*` and `/tunnel*` to `127.0.0.1:8787`, and everything else to `127.0.0.1:3100`, with response buffering off for `/api/stream`. Set `ADDRESS_HEADER`/`XFF_DEPTH` on `web` to match your proxy.
- Overridable: `ENV_FILE`, `DB_PORT`, `WEB_PORT`, `GATEWAY_HOST_PORT`.

**Cloudflare Tunnel.** School (MEB) networks can block direct connections to the server or to Let's Encrypt, so the console is served through Cloudflare's edge. The server only makes an outbound connection and needs no open ports or certificates. The domain's DNS must be on Cloudflare.

1. In Zero Trust → Networks → Tunnels, create a cloudflared tunnel and put its token in `.env` as `TUNNEL_TOKEN`.
2. Add the public hostnames in this order (the first match wins):
   - `<console>`, path `^/(agent|tunnel)` → `http://gateway:8787`
   - `mobile-api.<domain>` → `http://mobile-api:8790`
   - `<console>`, no path → `http://web:3000`
3. Leave "Disable Chunked Encoding" off so the SSE stream at `/api/stream` works.

### Mobile API on the server

The Android/iOS clients talk to the JSON API in `mobile/server`, not to the SvelteKit HTML routes. It
shares the same Postgres, `BETTER_AUTH_SECRET`, `TUNNEL_TICKET_SECRET` and `SIGNING_KEY_SEED` as the
gateway, so remote-desktop tickets and RBAC stay identical.

```sh
# .env on the server
MOBILE_ORIGIN=https://mobile-api.<domain>
MOBILE_API_PORT=8791

# the mobile API is the `mobile` profile; deploy/deploy.sh always enables it
docker compose --profile full --profile tunnel --profile mobile up -d --build

curl https://mobile-api.<domain>/health   # {"ok":true}
```

CI builds it as `ghcr.io/isrky/smartboard-fleet-management/mobile:<sha>` and deploys it with web and
gateway; a release whose mobile API doesn't come up healthy is rolled back like the rest.

The tunnel hostname above is what makes the API public; the container itself only binds
`127.0.0.1:${MOBILE_API_PORT}`. The app defaults to `https://tebesir-mobile.isrky.dev`; the login
screen's **Sunucu** field overrides it on the device and persists the choice.

### Signed artifacts

```sh
mobile/dist/TebesirMobile-0.2.0.apk       # release APK, self-signed, install with adb
mobile/dist/TebesirMobile-0.2.0-dev.ipa   # development-signed IPA (registered devices only)
```

- The APK is signed with `mobile/android/release.keystore` (alias `tebesir`, store/key password
  from `TEBESIR_STORE_PASSWORD` / `TEBESIR_KEY_PASSWORD`). Keep that file for future updates; a different key makes updates impossible.
- The IPA is signed with the team `Q9A23RX83H` and runs only on devices registered with it, until its
  provisioning profile expires after a year. To add a device, connect it to a Mac with Xcode (USB or the same
  network) and build for it with
  `xcodebuild … -allowProvisioningUpdates -allowProvisioningDeviceRegistration`; it is not a
  TestFlight/App Store build.
- Rebuild the APK with a different server baked in:
  `./gradlew :app:assembleRelease -PmobileApiUrl=https://mobile-api.example.com`.
- Rebuild the IPA after changing the server default: update `ServerConfig.defaultBaseURL` in
  `mobile/ios/Tebesir/API.swift` and archive again.

Cloudflare limits request bodies to 100 MB on the Free plan. This covers agent release uploads, which are well under that. Idle WebSockets are closed after about 100 s: agents send a heartbeat every 30 s, and the gateway pings remote-desktop tunnels.

**Schema changes:** edit `src/lib/server/db/schema/`, then run `bun run db:generate` and commit the new `drizzle/` file, then `bun run db:migrate`. `drizzle-kit push` (`db:push`) is not used, dev included. A migration must keep working with the previous release, since a failed deploy rolls back the images but not the schema (add first, drop in a later release).

**Dry-run the production stack locally** under a separate project name, with its own env file (never your `.env`):

```sh
docker compose -p tebesir-prodtest --env-file prodtest.env --profile full up -d --build
```

Without `--profile tunnel` the stack is reachable on `127.0.0.1:3100` (web) and `127.0.0.1:8787` (gateway). Run one gateway instance (it owns presence).
