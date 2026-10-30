# etap-agent

Fleet management agent for **Pardus ETAP 23** smartboards. It runs as a root
systemd service, connects *out* to the fleet gateway (no inbound ports), reports
health and inventory, and executes commands from the web panel.

## Install on a board (school IT)

You need the `.deb` file and an **enrollment token** from the web panel
(Cihazlar → Kayıt tokeni).

```sh
sudo apt install ./etap-agent_0.1.0_amd64.deb
sudo etap-agent enroll --server https://FILO-SUNUCUSU --token TOKEN
etap-agent status
```

**Tek satırda kurulum (Türkçe):**

```sh
sudo apt install -y ./etap-agent_*_amd64.deb && sudo etap-agent enroll --server https://FILO-SUNUCUSU --token TOKENINIZ && etap-agent status
```

`status` should show `enrolled: yes` and, within a few seconds, `connected: true`.
The service starts automatically at boot (`systemctl status etap-agent`).

### Many boards at once

The quickest way is the short command shown on the enrollment page, typed on each board:

```sh
wget -qO- https://FILO-SUNUCUSU/i/ABCD-EFGH-JKMN | sudo sh
```

For a USB stick, put `kur.sh` (downloaded from the same page) next to the `.deb` and run
`sudo sh /media/*/*/kur.sh` on each board. Both are safe to re-run; an already enrolled board
is left alone unless you pass `FORCE=1` (`sudo FORCE=1 sh kur.sh`).

When imaging boards, put the token in `/etc/etap-agent/config.yaml` before (or after) installing and the
service enrolls itself on first start:

```yaml
serverUrl: "https://FILO-SUNUCUSU"
enrollToken: "TOKEN"
```

### Proxy

If the school network needs a proxy, create `/etc/default/etap-agent`:

```sh
HTTPS_PROXY=http://proxy.okul.local:3128
```

then `sudo systemctl restart etap-agent`.

## Troubleshooting

| Check | Command |
|---|---|
| Service state | `systemctl status etap-agent` |
| Logs | `journalctl -u etap-agent -f` |
| Enrollment / connection | `etap-agent status` |
| Re-enroll (board replaced / token changed) | `sudo etap-agent enroll --server URL --token T --force` |
| Remove | `sudo apt purge etap-agent` (also deletes `/var/lib/etap-agent`) |

Files: binary `/usr/bin/etap-agent`, config `/etc/etap-agent/config.yaml`,
identity and queued data `/var/lib/etap-agent/` (mode 0700; `state.json` holds the
device private key — do not copy it between boards).

Optional helpers (installed as recommendations): `x11vnc` (remote desktop),
`zenity` (fullscreen messages / consent prompt), `pulseaudio-utils` (volume),
`x11-xserver-utils` (brightness fallback, screen state). Screenshots use `ffmpeg`
(single X11 frame, silent), then ImageMagick `import`, `scrot` or `gnome-screenshot`.
A screenshot command may carry `thumb: { width, quality }`; the agent then answers
with a small JPEG (`cmd.result.data.imageBase64`) for the console's live tiles.

## Development

Go is not needed globally; use nix:

```sh
cd agent
nix shell nixpkgs#go -c go test ./...
nix shell nixpkgs#go nixpkgs#nfpm -c make deb VERSION=0.1.0     # dist/etap-agent_0.1.0_amd64.deb
nix shell nixpkgs#go -c go run ./cmd/fake-fleet -n 50 -server http://localhost:5173 -token TOKEN
```

`fake-fleet` enrolls N simulated boards (identities in a temp dir, or `-state DIR`
to reuse them), connects them to the gateway, streams randomized telemetry and
events, and answers commands with fake results (screenshot returns a generated
PNG; reboot disconnects for ~20 s). Protocol: `../protocol/PROTOCOL.md`.
