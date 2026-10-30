# Agent ↔ Gateway Protocol v1

Source of truth for shapes: `src/lib/protocol/index.ts` (zod). Golden examples: `protocol/fixtures/<type>.json` — both the TS tests and the Go agent tests (`agent/internal/proto`) must decode every fixture.

## Transport

- Agent dials `wss://<gateway>/agent` (outbound only; works behind NAT, honours `HTTPS_PROXY`).
- Text frames: JSON envelope `{ "v": 1, "type": "...", "id": "<uuid>", "ts": <epoch ms>, "payload": {...} }`.
- Binary frames: tunnel data only (remote desktop and web terminal): `[0x01][16-byte session uuid][bytes]`.
- Max frame 16 MiB (screenshots travel as base64 in `cmd.result.data.pngBase64`; a downscaled
  live preview uses `data.imageBase64` + `data.mimeType` instead).

## Live screen previews

`cmd` with `kind: "screenshot"` and `args.thumb = { width, quality }` asks for a small JPEG
rather than the full PNG. The gateway uses these as _ephemeral_ commands: no `command` row is
written, the result is kept in gateway memory only, and it is served to the console through
`GET /internal/thumb` (web → gateway, internal token). An agent that does not know `thumb`
ignores it and answers with the usual PNG.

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

| Gateway → agent                | Meaning                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `cmd`                          | execute a catalog command (`kind` + `args`), reject if `now > deadline`                       |
| `cmd.cancel`                   | best-effort cancel of a running command                                                       |
| `config.update`                | replace config (intervals, power schedule, signing key)                                       |
| `tunnel.open` / `tunnel.close` | start/stop a local VNC server (`vnc`) or root shell (`pty`) and pipe it through binary frames |

The gateway marks a device offline after `3 × heartbeatSec` without any frame.

### ETA Kayıt registration

`inventory.etaRegistration` (optional) is the board's entry in MEB's ETA Kayıt registry. ETA Kayıt (`eta-register`) stores nothing on the board, so an agent where `/usr/share/pardus/eta-register` exists queries `GET http://api-etap.eba.gov.tr:1000/api/board/check?mac=<MAC>` (header `etap-app-code`, as in eta-register 2.0.8). The key is the first non-loopback, non-wireless interface in `/sys/class/net`, upper-cased. Lookups happen at most once a day, or once an hour after a failure. The field is omitted while the registry is unreachable; the gateway keeps the last value. A device with no room whose registry `schoolCode` equals its school's kurum kodu is put in the room named `unitName`, and the room is created if missing.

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
2. Gateway sends `tunnel.open` to the agent; agent starts `x11vnc` on a private unix socket (X11 only — Wayland is refused) and shows an on-screen indicator (and a consent prompt when `remoteConsentRequired`). The optional `tunnel.open.scale` (`WxH`, `vnc` only) downsamples the framebuffer before encoding, e.g. `1280x720` on a slow link, and the optional `tunnel.open.depth` (`8`, `16`, `24`, `32`; `vnc` only) makes x11vnc convert the framebuffer to that colour depth — the experimental profile sends `16` to cut encoding work on CPU-bound boards.
3. Agent replies `tunnel.ready`; bytes flow browser ⇄ gateway ⇄ agent as binary frames. noVNC in the browser speaks RFB over that socket.
4. Either side sends `tunnel.close`.

## Web terminal

Same flow and ticket as remote desktop, with `tunnel.open {kind: "pty", cols, rows}`; `viewOnly` is `false` and `cols`/`rows` (1–1000, optional, default 80×24) set the initial window size.

- The agent runs `/bin/bash -l` as root on a new pseudo-terminal (`TERM=xterm-256color`, cwd `/root`). There is no consent prompt or on-screen indicator; the console allows it for superadmins only and audits every session.
- Tunnel bytes agent → browser are raw PTY output. Browser → agent bytes are one typed payload per WebSocket message (the gateway relays them without reading them):
  - `[0x00][bytes]`: keystrokes.
  - `[0x01][cols u16 BE][rows u16 BE]`: window resize.
- Unknown payload types close the tunnel with `pty_error`. When the shell exits the agent sends `tunnel.close {reason: "shell_exited"}`; `tunnel.ready.error` is `pty_unavailable` if the shell cannot start.
- The agent reports the `pty` capability when `/bin/bash` exists.
