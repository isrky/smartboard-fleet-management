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
bun run db:push                   # apply schema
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

Create an enrollment token under **Tahta ekle / Add boards**, then on the board:

```sh
wget -qO /tmp/etap-agent.deb https://<console>/api/agent/releases/latest
sudo apt install -y /tmp/etap-agent.deb
sudo etap-agent enroll --server https://<console> --token <TOKEN>
```

Details and build instructions: [`agent/README.md`](agent/README.md).

## Production

```sh
cp .env.example .env    # fill in secrets, ORIGIN=https://<console>, GATEWAY_PUBLIC_URL=wss://<console>
SITE_ADDRESS=<console> docker compose --profile full up -d --build
# on the server, from the checkout (the DB port is bound to 127.0.0.1:5434):
bun run db:push
bun run seed -- --email <first-admin-email> --password '<strong password>'
```

Caddy terminates TLS and routes `/agent` and `/tunnel` to the gateway, everything else to the web console. Run one gateway instance (it owns presence).
