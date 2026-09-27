# Agent ↔ Gateway Protocol v1

Source of truth for shapes: `src/lib/protocol/index.ts` (zod). Golden examples: `protocol/fixtures/<type>.json` — both the TS tests and the Go agent tests (`agent/internal/proto`) must decode every fixture.

## Transport

- Agent dials `wss://<gateway>/agent` (outbound only; works behind NAT, honours `HTTPS_PROXY`).
- Text frames: JSON envelope `{ "v": 1, "type": "...", "id": "<uuid>", "ts": <epoch ms>, "payload": {...} }`.
- Binary frames: remote-desktop tunnel data only: `[0x01][16-byte session uuid][bytes]`.
- Max frame 16 MiB (screenshots travel as base64 in `cmd.result.data.pngBase64`).

## Enrollment (HTTP, once)

`POST /api/enroll` on the web app with `{ token, publicKey, hostname, serial, macs, agentVersion }`.
`publicKey` = base64 of the raw 32-byte Ed25519 public key generated on the board.
Response: `{ deviceId, gatewayUrl, signingPublicKey }`. The agent stores these plus its private key in `/var/lib/etap-agent/state.json` (mode 0600).

## Handshake

1. Gateway → `challenge { nonce }` (base64, 32 random bytes).
2. Agent → `auth { deviceId, signature }` — base64 Ed25519 signature over the ASCII string `etap-agent-auth:v1:<nonce>:<deviceId>`.
3. Gateway → `welcome { serverTime, config }` on success, or `error { code: "auth_failed" }` then close (code 4001). If the gateway sees no valid `auth` within 10 s it closes (4000).
4. Agent → `hello`, then `inventory` (full), then `telemetry`.

A second connection for the same device replaces the first (old socket closed with 4002).

## Steady state

| Agent → gateway                           | When                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `heartbeat`                               | every `config.heartbeatSec`                                                                    |
| `telemetry`                               | every `config.telemetrySec`                                                                    |
| `inventory`                               | on connect (`packages.full = true`), every `inventorySec`, and when dpkg status changes (diff) |
| `event`                                   | boot, shutdown, login/logout, USB insert/remove, agent errors                                  |
| `cmd.ack` / `cmd.progress` / `cmd.result` | command lifecycle                                                                              |
| `tunnel.ready`                            | after `tunnel.open`                                                                            |

| Gateway → agent                | Meaning                                                                 |
| ------------------------------ | ----------------------------------------------------------------------- |
| `cmd`                          | execute a catalog command (`kind` + `args`), reject if `now > deadline` |
| `cmd.cancel`                   | best-effort cancel of a running command                                 |
| `config.update`                | replace config (intervals, power schedule, signing key)                 |
| `tunnel.open` / `tunnel.close` | start/stop a local VNC server and pipe it through binary frames         |

The gateway marks a device offline after `3 × heartbeatSec` without any frame.

## Commands

Closed catalog — see `commandArgs` in the TS source. Rules:

- **Idempotent**: agent remembers the last 500 `commandId`s on disk and answers a duplicate with `cmd.ack` only.
- **Deadline**: expired commands produce `cmd.result { ok:false, error:"expired" }`.
- `run_script` / `agent_update`: agent verifies `sha256(body|download) == sha256` and Ed25519 `signature` over the ASCII hex digest with `config.signingPublicKey`; refuses otherwise.
- `reboot` / `shutdown`: agent sends `cmd.result` **before** acting.
- Output truncated to 64 KiB.

## Offline behaviour

- Reconnect with exponential backoff, 1 s → 5 min, full jitter.
- Telemetry and events generated while offline are kept in a bounded on-disk outbox (last 500 frames) and flushed after `welcome`.
- Pending commands are persisted server-side and re-sent on reconnect until their deadline.
- Power schedule is enforced locally by the agent, so it works without connectivity.

## Remote desktop

1. Browser asks the web app for a tunnel ticket (HMAC, 60 s) and opens `wss://<gateway>/tunnel?ticket=…`.
2. Gateway sends `tunnel.open` to the agent; agent starts `x11vnc -localhost` (X11) or uses `gnome-remote-desktop` (Wayland) and shows an on-screen indicator (and a consent prompt when `remoteConsentRequired`).
3. Agent replies `tunnel.ready`; bytes flow browser ⇄ gateway ⇄ agent as binary frames. noVNC in the browser speaks RFB over that socket.
4. Either side sends `tunnel.close`.
