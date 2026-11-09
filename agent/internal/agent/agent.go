// Package agent wires the on-board agent together: connection, telemetry,
// inventory, events, command execution, tunnels and the power schedule.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	osexec "os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/smartboard-fleet/agent/internal/conn"
	"github.com/smartboard-fleet/agent/internal/enroll"
	"github.com/smartboard-fleet/agent/internal/etareg"
	"github.com/smartboard-fleet/agent/internal/events"
	"github.com/smartboard-fleet/agent/internal/exec"
	"github.com/smartboard-fleet/agent/internal/inventory"
	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/schedule"
	"github.com/smartboard-fleet/agent/internal/session"
	"github.com/smartboard-fleet/agent/internal/state"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
	"github.com/smartboard-fleet/agent/internal/telemetry"
	"github.com/smartboard-fleet/agent/internal/tunnel"
	"github.com/smartboard-fleet/agent/internal/update"
	"github.com/smartboard-fleet/agent/internal/version"
)

// DefaultAgentConfig is used until the gateway pushes one.
var DefaultAgentConfig = proto.AgentConfig{HeartbeatSec: 30, TelemetrySec: 60, InventorySec: 86400}

// Hooks lets tests replace actions that touch the machine.
type Hooks struct {
	// PowerAction runs "reboot" or "poweroff".
	PowerAction func(ctx context.Context, action string) error
	// SetWake programs the RTC alarm.
	SetWake func(ctx context.Context, at time.Time) error
	// Restart restarts the service after a self-update.
	Restart func(ctx context.Context) error
	// DisableWatchers skips USB/login polling and the dpkg watcher.
	DisableWatchers bool
	// EtaLookup fetches the ETA Kayıt registration; nil (no data) when ETA
	// Kayıt is not installed.
	EtaLookup func(ctx context.Context) (*proto.EtaRegistration, error)
}

// Agent is the running on-board agent.
type Agent struct {
	cfg   FileConfig
	log   *slog.Logger
	store *state.Store
	hooks Hooks

	client  *conn.Client
	exec    *exec.Executor
	tunnels *tunnel.Manager
	sched   *schedule.Scheduler
	tel     *telemetry.Collector

	ctx       context.Context // agent lifetime (commands outlive sessions)
	cfgMu     sync.Mutex
	cfgNotify chan struct{} // closed and replaced on config change

	invMu     sync.Mutex
	lastPkgs  inventory.PackageMap
	eta       *proto.EtaRegistration // guarded by invMu
	etaTried  time.Time
	connected atomic.Bool

	errMu      sync.Mutex
	lastErrors map[string]time.Time
}

// New prepares an agent from its file config and state store.
func New(cfg FileConfig, log *slog.Logger, store *state.Store, hooks Hooks) *Agent {
	a := &Agent{cfg: cfg, log: log, store: store, hooks: hooks, cfgNotify: make(chan struct{}), lastErrors: map[string]time.Time{}}
	if a.hooks.PowerAction == nil {
		a.hooks.PowerAction = func(ctx context.Context, action string) error {
			return osexec.CommandContext(ctx, "systemctl", action).Run()
		}
	}
	if a.hooks.SetWake == nil {
		a.hooks.SetWake = func(ctx context.Context, at time.Time) error {
			out, err := osexec.CommandContext(ctx, "rtcwake", schedule.WakeArgs(at)...).CombinedOutput()
			if err != nil {
				return fmt.Errorf("%w: %s", err, strings.TrimSpace(string(out)))
			}
			return nil
		}
	}
	if a.hooks.Restart == nil {
		a.hooks.Restart = update.Restart
	}
	if a.hooks.EtaLookup == nil {
		a.hooks.EtaLookup = func(ctx context.Context) (*proto.EtaRegistration, error) {
			if !etareg.Installed() {
				return nil, nil
			}
			return etareg.Lookup(ctx, nil)
		}
	}
	return a
}

// WaitForEnrollment blocks until the state is enrolled, auto-enrolling
// with the configured token when present.
func (a *Agent) WaitForEnrollment(ctx context.Context) error {
	logged := false
	for attempt := 0; ; attempt++ {
		if a.store.Get().Enrolled() {
			return nil
		}
		if a.cfg.ServerURL != "" && a.cfg.EnrollToken != "" {
			res, err := enroll.Enroll(ctx, nil, a.cfg.ServerURL, a.cfg.EnrollToken, LocalDevice())
			if err == nil {
				a.log.Info("enrolled", "deviceId", res.Response.DeviceID)
				return enroll.Save(a.store, res)
			}
			a.log.Warn("auto-enrollment failed", "err", err)
		} else if !logged {
			a.log.Warn("not enrolled; run `etap-agent enroll --server URL --token T` (waiting)")
			logged = true
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(conn.DefaultBackoff.Delay(min(attempt, 6)) + 10*time.Second):
		}
		// `etap-agent enroll` writes the file from another process; reload it.
		if s, err := state.Open(a.cfg.StateDir); err == nil && s.Get().Enrolled() {
			a.store = s
		}
	}
}

// LocalDevice describes this board for enrollment. Only physical NICs are
// reported: the server identifies re-imaged boards by these MACs.
func LocalDevice() enroll.Device {
	d := enroll.Device{Hostname: sysinfo.Hostname(), Serial: inventory.Serial(), AgentVersion: version.Version, MACs: []string{}}
	if ifs, err := sysinfo.Interfaces(); err == nil {
		for _, i := range ifs {
			if sysinfo.IsPhysical(i.Name) {
				d.MACs = append(d.MACs, i.MAC)
			}
		}
	}
	return d
}

// Run executes the agent until ctx is cancelled. The state must be enrolled.
func (a *Agent) Run(ctx context.Context) error {
	st := a.store.Get()
	if !st.Enrolled() {
		return errors.New("not enrolled")
	}
	key, err := st.Key()
	if err != nil {
		return err
	}
	gw := st.GatewayURL
	if a.cfg.GatewayURL != "" {
		gw = a.cfg.GatewayURL
	}
	gwURL, err := conn.NormalizeURL(gw)
	if err != nil {
		return err
	}
	outbox, err := conn.OpenOutbox(filepath.Join(a.cfg.StateDir, "outbox.jsonl"), conn.DefaultOutboxSize)
	if err != nil {
		return fmt.Errorf("outbox: %w", err)
	}
	a.ctx = ctx
	a.tel = telemetry.New()
	cfg := a.config()

	a.client = conn.New(conn.Config{
		URL: gwURL, DeviceID: st.DeviceID, Key: key, Handler: a, Outbox: outbox,
		Hello: a.hello, Uptime: func() float64 { u, _ := sysinfo.Uptime(); return u },
		Logger: a.log.With("component", "conn"), UserAgent: "etap-agent/" + version.Version,
	})
	a.client.SetHeartbeat(cfg.HeartbeatSec)

	a.sched = schedule.New(a.log.With("component", "schedule"), cfg.PowerSchedule)
	a.sched.Warn = func(ctx context.Context, off time.Time) {
		_ = session.NotifyActive(ctx, "Tahta kapanacak",
			fmt.Sprintf("Tahta %s saatinde otomatik olarak kapanacak. Lütfen çalışmanızı kaydedin.", off.Format("15:04")),
			"critical", 0)
	}
	a.sched.SetWake = a.hooks.SetWake
	a.sched.Poweroff = func(ctx context.Context) error {
		a.emitShutdown("zamanlanmış kapanma")
		return a.hooks.PowerAction(ctx, "poweroff")
	}

	a.tunnels = tunnel.NewManager(a.log.With("component", "tunnel"), a.client, func() bool { return a.config().RemoteConsentRequired })

	a.exec = exec.New(exec.Deps{
		Log:        a.log.With("component", "exec"),
		SigningKey: func() string { return a.store.Get().EffectiveSigningKey() },
		Progress: func(id string, pct float64, msg string) {
			_ = a.client.Send(ctx, &proto.CmdProgress{CommandID: id, Pct: pct, Message: msg})
		},
		AfterApt:         func() { a.sendInventoryDiff(ctx) },
		SetPowerSchedule: a.setPowerSchedule,
		PowerAction: func(action string) {
			a.emitShutdown("uzaktan komut: " + action)
			if err := a.hooks.PowerAction(context.Background(), action); err != nil {
				a.agentError("power action failed", err)
			}
		},
		Updater:   update.New(),
		Restart:   a.hooks.Restart,
		ScriptDir: filepath.Join(a.cfg.StateDir, "scripts"),
	})

	a.checkBoot()
	a.writeStatus("")

	var wg sync.WaitGroup
	start := func(f func(context.Context)) {
		wg.Add(1)
		go func() { defer wg.Done(); f(ctx) }()
	}
	start(func(ctx context.Context) { _ = a.client.Run(ctx) })
	start(a.telemetryLoop)
	start(a.inventoryLoop)
	start(a.screenshotToolLoop)
	start(a.touchLoop)
	start(a.sched.Run)
	if !a.hooks.DisableWatchers {
		start(events.NewWatcher(a.log.With("component", "events"), a.emit).Run)
	}
	<-ctx.Done()
	a.onStop()
	wg.Wait()
	return nil
}

// ---------------------------------------------------------------------------
// conn.Handler

// screenshotToolLoop keeps automatic previews silent: a board with only gnome-screenshot
// would flash on every capture. ffmpeg grabs and downscales X11 in one shot (and ships
// ffplay for video), while grim is the silent Wayland grabber.
func (a *Agent) screenshotToolLoop(ctx context.Context) {
	a.ensureScreenshotTool(ctx)
	t := time.NewTicker(15 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			a.ensureScreenshotTool(ctx)
		}
	}
}

// toolMarker records the last install attempt: "ok <time>" or "fail <time>". A failure is
// retried after 30 minutes (the first attempt often races the network at boot), a success is
// not repeated for a day.
func (a *Agent) toolMarker() (ok bool, age time.Duration, seen bool) {
	b, err := os.ReadFile(filepath.Join(a.cfg.StateDir, "screenshot-tool"))
	if err != nil {
		return false, 0, false
	}
	parts := strings.Fields(string(b))
	if len(parts) == 0 {
		return false, 0, false
	}
	at, err := time.Parse(time.RFC3339, parts[0])
	if err != nil {
		return false, 0, false
	}
	return len(parts) > 1 && parts[1] == "ok", time.Since(at), true
}

func (a *Agent) writeToolMarker(ok bool) {
	state := "fail"
	if ok {
		state = "ok"
	}
	_ = os.MkdirAll(a.cfg.StateDir, 0o755)
	_ = os.WriteFile(filepath.Join(a.cfg.StateDir, "screenshot-tool"),
		[]byte(time.Now().Format(time.RFC3339)+" "+state), 0o644)
}

func (a *Agent) ensureScreenshotTool(ctx context.Context) {
	if ok, age, seen := a.toolMarker(); seen {
		if (ok && age < 24*time.Hour) || (!ok && age < 30*time.Minute) {
			return // attempted recently; do not hammer apt
		}
	}
	has := func(names ...string) bool {
		for _, n := range names {
			if _, err := osexec.LookPath(n); err == nil {
				return true
			}
		}
		return false
	}
	display := session.DisplayServer(ctx)
	var pkgs []string
	switch display {
	case "x11":
		// ffmpeg is both the silent grabber and the downscaler used by live previews.
		if has("ffmpeg") {
			return
		}
		pkgs = []string{"ffmpeg"}
		if !has("scrot") {
			// scrot is tiny and covers ffmpeg packages that ship without x11grab.
			pkgs = append(pkgs, "scrot")
		}
	case "wayland":
		if has("grim") {
			return
		}
		pkgs = []string{"grim"}
	default:
		// Nobody is logged in yet: retry soon rather than write a 24 h backoff.
		a.writeToolMarker(false)
		return
	}
	a.log.Info("installing silent screenshot tool", "packages", strings.Join(pkgs, ","), "display", display)
	ictx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	run := func(args ...string) error {
		cmd := osexec.CommandContext(ictx, "apt-get", args...)
		cmd.Env = append(os.Environ(), "DEBIAN_FRONTEND=noninteractive", "APT_LISTCHANGES_FRONTEND=none")
		out, err := cmd.CombinedOutput()
		if err != nil {
			a.log.Warn("apt-get failed", "args", strings.Join(args, " "), "err", err, "output", strings.TrimSpace(string(out)))
		}
		return err
	}
	install := func() error {
		aptArgs := append([]string{"install", "-y", "--no-install-recommends"}, pkgs...)
		return run(aptArgs...)
	}
	if err := install(); err != nil {
		// A stale package index is the common cause; refresh once and retry.
		_ = run("update", "-qq")
		if err := install(); err != nil {
			a.log.Warn("screenshot tool install failed", "packages", strings.Join(pkgs, ","), "err", err)
			a.writeToolMarker(false)
			return
		}
	}
	a.writeToolMarker(true)
	a.log.Info("screenshot tool installed", "packages", strings.Join(pkgs, ","))
	// The hello carries the new capabilities (screenshot_silent) and the full inventory makes
	// previews resume without waiting for a reconnect.
	a.sendFullInventory(ctx)
	if err := a.client.Send(ctx, a.hello()); err != nil {
		a.log.Warn("capabilities not refreshed", "err", err)
	}
}

// OnConnected sends the initial inventory and telemetry.
func (a *Agent) OnConnected(ctx context.Context, w *proto.Welcome) {
	a.connected.Store(true)
	a.applyConfig(w.Config)
	a.writeStatus("")
	a.sendFullInventory(ctx)
	_ = a.client.Send(ctx, a.tel.Collect(ctx))
}

// OnMessage dispatches gateway frames.
func (a *Agent) OnMessage(ctx context.Context, m *proto.Message) {
	switch p := m.Payload.(type) {
	case *proto.Cmd:
		a.handleCmd(ctx, p)
	case *proto.CmdCancel:
		if a.exec.Cancel(p.CommandID) {
			a.log.Info("command cancelled", "commandId", p.CommandID)
		}
	case *proto.ConfigUpdate:
		a.applyConfig(p.Config)
	case *proto.TunnelOpen:
		a.tunnels.Open(a.ctx, p)
	case *proto.TunnelClose:
		a.tunnels.Close(a.ctx, p.SessionID, p.Reason, false)
	case *proto.Error:
		// already logged by conn
	default:
		a.log.Debug("ignoring message", "type", m.Type)
	}
}

// OnBinary routes tunnel data.
func (a *Agent) OnBinary(ctx context.Context, frame []byte) { a.tunnels.HandleFrame(ctx, frame) }

// OnDisconnected closes tunnels (their socket is gone).
func (a *Agent) OnDisconnected(err error) {
	a.connected.Store(false)
	a.tunnels.CloseAll(a.ctx, "agent_disconnected")
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	a.writeStatus(msg)
}

// ---------------------------------------------------------------------------

func (a *Agent) handleCmd(ctx context.Context, c *proto.Cmd) {
	log := a.log.With("commandId", c.CommandID, "kind", c.Kind)
	fresh, err := a.store.RememberCommand(c.CommandID)
	if err != nil {
		log.Warn("could not persist command id", "err", err)
	}
	_ = a.client.Send(ctx, &proto.CmdAck{CommandID: c.CommandID})
	if !fresh {
		log.Info("duplicate command, ack only")
		return
	}
	log.Info("command received")
	go func() {
		start := time.Now()
		res := a.exec.Execute(a.ctx, c)
		if res.OK {
			// Remember the touch state so a reboot or a new login cannot silently undo it.
			if locked, isTouch := exec.TouchKind(c.Kind); isTouch {
				if err := a.store.Update(func(st *state.State) { st.TouchLocked = locked }); err != nil {
					log.Warn("could not persist touch state", "err", err)
				}
			}
		}
		log.Info("command finished", "ok", res.OK, "error", res.Error, "duration", time.Since(start).Round(time.Millisecond).String())
		if err := a.client.Send(a.ctx, &res.CmdResult); err != nil {
			log.Warn("result not delivered", "err", err)
		}
		if res.After != nil {
			res.After()
		}
	}()
}

func (a *Agent) config() proto.AgentConfig {
	if c := a.store.Get().Config; c != nil {
		return *c
	}
	return DefaultAgentConfig
}

func (a *Agent) applyConfig(c proto.AgentConfig) {
	if err := a.store.Update(func(st *state.State) { st.Config = &c }); err != nil {
		a.log.Warn("could not persist config", "err", err)
	}
	a.client.SetHeartbeat(c.HeartbeatSec)
	a.sched.Set(c.PowerSchedule)
	a.cfgMu.Lock()
	close(a.cfgNotify)
	a.cfgNotify = make(chan struct{})
	a.cfgMu.Unlock()
}

func (a *Agent) configChanged() <-chan struct{} {
	a.cfgMu.Lock()
	defer a.cfgMu.Unlock()
	return a.cfgNotify
}

func (a *Agent) setPowerSchedule(s *proto.PowerSchedule) error {
	c := a.config()
	c.PowerSchedule = s
	if err := a.store.Update(func(st *state.State) { st.Config = &c }); err != nil {
		return err
	}
	a.sched.Set(s)
	return nil
}

// Capabilities reports optional features available on this board. displayServer decides which
// capture tools can actually be used, and therefore whether a capture is silent.
func Capabilities(displayServer string) []string {
	has := func(bins ...string) bool {
		for _, b := range bins {
			if _, err := osexec.LookPath(b); err == nil {
				return true
			}
		}
		return false
	}
	caps := []string{"apt", "run_script", "wol", "power_schedule", "logs"}
	if has("x11vnc") {
		caps = append(caps, "vnc")
	}
	if _, err := os.Stat(tunnel.Shell[0]); err == nil {
		caps = append(caps, "pty")
	}
	if has("ffmpeg", "gnome-screenshot", "import", "scrot") || has("grim") {
		caps = append(caps, "screenshot")
	}
	// gnome-screenshot flashes the screen. Only advertise automatic previews when a silent
	// grabber exists for the active display server: scrot/ffmpeg/import on X11, grim on Wayland.
	silent := false
	if displayServer == "wayland" {
		silent = has("grim")
	} else if displayServer == "x11" {
		silent = has("scrot", "ffmpeg", "import")
	}
	if silent {
		caps = append(caps, "screenshot_silent")
	}
	if bl, _ := filepath.Glob(exec.BacklightDir + "/*"); len(bl) > 0 || has("xrandr") {
		caps = append(caps, "brightness")
	}
	if has("pactl", "amixer") {
		caps = append(caps, "volume")
	}
	if has("notify-send") {
		caps = append(caps, "message")
	}
	if has("rtcwake") {
		caps = append(caps, "rtcwake")
	}
	return caps
}

func (a *Agent) hello() *proto.Hello {
	ctx, cancel := context.WithTimeout(a.ctx, 10*time.Second)
	defer cancel()
	osr := sysinfo.OSRelease()
	pretty := osr["PRETTY_NAME"]
	if pretty == "" {
		pretty = "Linux"
	}
	boot, _ := sysinfo.BootTime()
	ds := session.DisplayServer(ctx)
	return &proto.Hello{
		AgentVersion:  version.Version,
		Hostname:      sysinfo.Hostname(),
		OSPrettyName:  pretty,
		EtapVersion:   inventory.EtapVersion(ctx, osr),
		Kernel:        sysinfo.Kernel(),
		DisplayServer: ds,
		Capabilities:  Capabilities(ds),
		BootTime:      boot.UnixMilli(),
	}
}

// touchLoop re-applies a persisted touch lock: after a reboot, or when the next lesson logs in.
// It only does work while a lock is armed, so an unlocked board pays nothing.
func (a *Agent) touchLoop(ctx context.Context) {
	applied := ""
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(20 * time.Second):
		}
		if !a.store.Get().TouchLocked {
			applied = ""
			continue
		}
		sess, err := a.exec.Session(ctx)
		if err != nil || sess.ID == applied {
			continue
		}
		if res := a.exec.SetTouch(ctx, sess, true); res.OK {
			applied = sess.ID
			a.log.Info("touch lock re-applied", "session", sess.ID)
		}
	}
}

func (a *Agent) telemetryLoop(ctx context.Context) {
	for {
		interval := time.Duration(a.config().TelemetrySec) * time.Second
		select {
		case <-ctx.Done():
			return
		case <-a.configChanged():
			continue
		case <-time.After(interval):
		}
		// Sent directly when online, queued in the outbox otherwise.
		if err := a.client.Send(ctx, a.tel.Collect(ctx)); err != nil {
			a.log.Debug("telemetry not sent", "err", err)
		}
	}
}

func (a *Agent) inventoryLoop(ctx context.Context) {
	stamp := inventory.DpkgStamp()
	lastFull := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
		if !a.connected.Load() {
			continue
		}
		if time.Since(lastFull) >= time.Duration(a.config().InventorySec)*time.Second {
			a.sendFullInventory(ctx)
			lastFull, stamp = time.Now(), inventory.DpkgStamp()
			continue
		}
		if a.hooks.DisableWatchers {
			continue
		}
		if s := inventory.DpkgStamp(); !s.Equal(stamp) {
			stamp = s
			a.sendInventoryDiff(ctx)
		}
	}
}

// etaInterval spaces out ETA Kayıt registry lookups; the classroom rarely changes.
const (
	etaInterval = 24 * time.Hour
	etaRetry    = time.Hour // after a failed lookup
)

// buildInventory must be called with invMu held.
func (a *Agent) buildInventory(ctx context.Context, pk proto.Packages) *proto.Inventory {
	sess, _ := session.Active(ctx)
	return &proto.Inventory{
		Hardware:        inventory.Hardware(ctx, sess),
		Packages:        pk,
		Upgradable:      inventory.Upgradable(ctx),
		EtaRegistration: a.etaRegistration(ctx),
	}
}

// etaRegistration returns the cached registry entry, refreshing it at most
// once per etaInterval. Must be called with invMu held.
func (a *Agent) etaRegistration(ctx context.Context) *proto.EtaRegistration {
	if time.Since(a.etaTried) < etaInterval {
		return a.eta
	}
	a.etaTried = time.Now()
	reg, err := a.hooks.EtaLookup(ctx)
	if err != nil {
		// The registry may be unreachable off the MEB network; not an agent fault.
		a.log.Warn("eta registry lookup failed", "err", err)
		a.etaTried = time.Now().Add(etaRetry - etaInterval)
		return a.eta
	}
	a.eta = reg
	return reg
}

func (a *Agent) sendFullInventory(ctx context.Context) {
	a.invMu.Lock()
	defer a.invMu.Unlock()
	pkgs, err := inventory.InstalledPackages(ctx)
	if err != nil {
		a.agentError("package inventory failed", err)
		pkgs = inventory.PackageMap{}
	}
	if err := a.client.Send(ctx, a.buildInventory(ctx, inventory.Full(pkgs))); err != nil {
		a.log.Warn("inventory not sent", "err", err)
		return
	}
	a.lastPkgs = pkgs
}

func (a *Agent) sendInventoryDiff(ctx context.Context) {
	a.invMu.Lock()
	defer a.invMu.Unlock()
	if a.lastPkgs == nil || !a.connected.Load() {
		return // a full inventory goes out on the next connect anyway
	}
	pkgs, err := inventory.InstalledPackages(ctx)
	if err != nil {
		a.agentError("package inventory failed", err)
		return
	}
	d := inventory.Diff(a.lastPkgs, pkgs)
	if inventory.Empty(d) {
		return
	}
	if err := a.client.Send(ctx, a.buildInventory(ctx, d)); err != nil {
		a.log.Warn("inventory diff not sent", "err", err)
		return
	}
	a.log.Info("inventory diff sent", "installed", len(d.Installed), "removed", len(d.Removed))
	a.lastPkgs = pkgs
}

func (a *Agent) emit(ev *proto.Event) {
	a.log.Info("event", "kind", ev.Kind, "message", ev.Message)
	if err := a.client.Send(a.ctx, ev); err != nil {
		a.log.Warn("event not sent", "kind", ev.Kind, "err", err)
	}
}

// agentError logs and reports an error event, at most once per 10 minutes per message.
func (a *Agent) agentError(msg string, err error) {
	a.log.Error(msg, "err", err)
	a.errMu.Lock()
	last, seen := a.lastErrors[msg]
	if seen && time.Since(last) < 10*time.Minute {
		a.errMu.Unlock()
		return
	}
	a.lastErrors[msg] = time.Now()
	a.errMu.Unlock()
	a.emit(&proto.Event{Kind: proto.EventAgentError, Message: msg, Data: map[string]any{"error": err.Error()}})
}

func (a *Agent) emitShutdown(reason string) {
	a.emit(&proto.Event{Kind: proto.EventShutdown, Message: "Tahta kapanıyor: " + reason, Data: map[string]any{"reason": reason}})
}

// checkBoot emits a boot event once per boot (bootTime changed).
func (a *Agent) checkBoot() {
	bt, err := sysinfo.BootTime()
	if err != nil {
		return
	}
	ms := bt.UnixMilli()
	last := a.store.Get().LastBootTime
	if last != 0 && abs(ms-last) < 5000 {
		return
	}
	_ = a.store.Update(func(st *state.State) { st.LastBootTime = ms })
	a.emit(&proto.Event{Kind: proto.EventBoot, Message: "Tahta açıldı", Data: map[string]any{"bootTime": ms}})
}

func abs(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}

// onStop reports a shutdown event when systemd is taking the machine down.
func (a *Agent) onStop() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, _ := osexec.CommandContext(ctx, "systemctl", "is-system-running").Output()
	if strings.TrimSpace(string(out)) == "stopping" {
		a.emitShutdownCtx(ctx)
	}
	a.tunnels.CloseAll(ctx, "agent_stopping")
}

func (a *Agent) emitShutdownCtx(ctx context.Context) {
	_ = a.client.Send(ctx, &proto.Event{Kind: proto.EventShutdown, Message: "Tahta kapanıyor", Data: nil})
}

// Status is written to <stateDir>/status.json for `etap-agent status`.
type Status struct {
	Connected bool   `json:"connected"`
	UpdatedAt string `json:"updatedAt"`
	LastError string `json:"lastError,omitempty"`
	Version   string `json:"version"`
	PID       int    `json:"pid"`
}

func (a *Agent) writeStatus(lastErr string) {
	s := Status{Connected: a.connected.Load(), UpdatedAt: time.Now().Format(time.RFC3339), LastError: lastErr, Version: version.Version, PID: os.Getpid()}
	b, _ := json.MarshalIndent(s, "", "  ")
	_ = state.WriteFileAtomic(filepath.Join(a.cfg.StateDir, "status.json"), b, 0o644)
}
