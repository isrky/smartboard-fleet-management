// Command fake-fleet simulates N enrolled smartboards against a real web app
// and gateway, for development and load testing without hardware.
//
//	go run ./cmd/fake-fleet -n 50 -server http://localhost:5173 -token T
//
// Each fake device enrolls once (identity kept in -state, a temp dir by
// default), connects through the real agent connection code, sends
// randomized telemetry/inventory/events and answers commands with fake
// success after a short delay.
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log/slog"
	"math/rand/v2"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"sync"
	"syscall"
	"time"

	"github.com/smartboard-fleet/agent/internal/conn"
	"github.com/smartboard-fleet/agent/internal/enroll"
	"github.com/smartboard-fleet/agent/internal/inventory"
	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/state"
	"github.com/smartboard-fleet/agent/internal/version"
)

func main() {
	n := flag.Int("n", 10, "number of fake devices")
	server := flag.String("server", "http://localhost:5173", "web app URL (for POST /api/enroll)")
	token := flag.String("token", "", "enrollment token (required for devices not yet enrolled)")
	gateway := flag.String("gateway", "", "override the gateway URL returned by enrollment")
	stateDir := flag.String("state", "", "directory for fake device identities (default: new temp dir)")
	stagger := flag.Duration("stagger", 5*time.Second, "spread initial connections over this duration")
	verbose := flag.Bool("v", false, "debug logging")
	flag.Parse()

	level := slog.LevelInfo
	if *verbose {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))

	if *stateDir == "" {
		d, err := os.MkdirTemp("", "fake-fleet-")
		if err != nil {
			log.Error("temp dir", "err", err)
			os.Exit(1)
		}
		*stateDir = d
	}
	log.Info("fake fleet starting", "devices", *n, "server", *server, "state", *stateDir)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var wg sync.WaitGroup
	for i := 1; i <= *n; i++ {
		d, err := newDevice(ctx, i, *stateDir, *server, *token, *gateway, log)
		if err != nil {
			log.Error("device setup failed", "device", i, "err", err)
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if *n > 1 && *stagger > 0 {
				select {
				case <-time.After(time.Duration(rand.Int64N(int64(*stagger)))):
				case <-ctx.Done():
					return
				}
			}
			d.run(ctx)
		}()
	}
	wg.Wait()
	log.Info("fake fleet stopped")
}

// ---------------------------------------------------------------------------

type device struct {
	idx      int
	log      *slog.Logger
	store    *state.Store
	gateway  string
	hostname string
	serial   string
	macs     []string
	rng      *rand.Rand

	mu       sync.Mutex
	client   *conn.Client
	bootTime time.Time
	cfg      proto.AgentConfig
	pkgs     inventory.PackageMap
	seen     map[string]bool
	user     *string
	cpu      float64
	volume   float64
	reboot   chan time.Duration // offline duration
	cfgBump  chan struct{}
}

func newDevice(ctx context.Context, i int, dir, server, token, gwOverride string, log *slog.Logger) (*device, error) {
	store, err := state.Open(filepath.Join(dir, fmt.Sprintf("dev-%04d", i)))
	if err != nil {
		return nil, err
	}
	d := &device{
		idx: i, store: store,
		hostname: fmt.Sprintf("fake-etap-%04d", i),
		serial:   fmt.Sprintf("FAKE%06d", i),
		macs:     []string{fmt.Sprintf("02:fa:%02x:%02x:%02x:01", i>>16&0xff, i>>8&0xff, i&0xff), fmt.Sprintf("02:fa:%02x:%02x:%02x:02", i>>16&0xff, i>>8&0xff, i&0xff)},
		rng:      rand.New(rand.NewPCG(uint64(i), uint64(time.Now().UnixNano()))),
		bootTime: time.Now().Add(-time.Duration(rand.IntN(8*3600)) * time.Second),
		cfg:      proto.AgentConfig{HeartbeatSec: 30, TelemetrySec: 60, InventorySec: 86400},
		seen:     map[string]bool{},
		reboot:   make(chan time.Duration, 1),
		cfgBump:  make(chan struct{}, 1),
	}
	d.log = log.With("device", d.hostname)
	d.pkgs = fakePackages(d.rng)
	d.cpu = 5 + d.rng.Float64()*20
	d.volume = float64(10 * d.rng.IntN(11))
	if d.rng.IntN(3) > 0 {
		d.user = proto.Ptr("ogretmen")
	}

	if !store.Get().Enrolled() {
		if token == "" {
			return nil, fmt.Errorf("not enrolled and no -token given")
		}
		res, err := enroll.Enroll(ctx, nil, server, token, enroll.Device{
			Hostname: d.hostname, Serial: d.serial, MACs: d.macs, AgentVersion: "fake-" + version.Version,
		})
		if err != nil {
			return nil, err
		}
		if err := enroll.Save(store, res); err != nil {
			return nil, err
		}
		d.log.Info("enrolled", "deviceId", res.Response.DeviceID)
	}
	d.gateway = store.Get().GatewayURL
	if gwOverride != "" {
		d.gateway = gwOverride
	}
	return d, nil
}

func (d *device) run(ctx context.Context) {
	st := d.store.Get()
	key, err := st.Key()
	if err != nil {
		d.log.Error("bad key", "err", err)
		return
	}
	url, err := conn.NormalizeURL(d.gateway)
	if err != nil {
		d.log.Error("bad gateway URL", "err", err)
		return
	}
	for ctx.Err() == nil {
		outbox, _ := conn.OpenOutbox("", conn.DefaultOutboxSize)
		client := conn.New(conn.Config{
			URL: url, DeviceID: st.DeviceID, Key: key, Handler: d, Outbox: outbox,
			Hello:     d.hello,
			Uptime:    func() float64 { return d.uptime() },
			Logger:    d.log,
			UserAgent: "fake-fleet/" + version.Version,
		})
		d.mu.Lock()
		d.client = client
		d.mu.Unlock()
		client.SetHeartbeat(d.config().HeartbeatSec)

		bootCtx, cancel := context.WithCancel(ctx)
		var wg sync.WaitGroup
		wg.Add(2)
		go func() { defer wg.Done(); _ = client.Run(bootCtx) }()
		go func() { defer wg.Done(); d.background(bootCtx) }()
		d.send(&proto.Event{Kind: proto.EventBoot, Message: "Tahta açıldı", Data: map[string]any{"bootTime": d.bootTime.UnixMilli()}})

		var offline time.Duration
		select {
		case <-ctx.Done():
		case offline = <-d.reboot:
		}
		cancel()
		wg.Wait()
		if ctx.Err() != nil {
			return
		}
		d.log.Info("simulating power cycle", "offline", offline)
		select {
		case <-ctx.Done():
			return
		case <-time.After(offline):
		}
		d.mu.Lock()
		d.bootTime = time.Now()
		d.mu.Unlock()
	}
}

func (d *device) config() proto.AgentConfig {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.cfg
}

func (d *device) uptime() float64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	return float64(int64(time.Since(d.bootTime).Seconds()))
}

func (d *device) send(p any) {
	d.mu.Lock()
	c := d.client
	d.mu.Unlock()
	if c == nil {
		return
	}
	if err := c.Send(context.Background(), p); err != nil {
		d.log.Debug("send failed", "err", err)
	}
}

func (d *device) hello() *proto.Hello {
	d.mu.Lock()
	defer d.mu.Unlock()
	return &proto.Hello{
		AgentVersion: "fake-" + version.Version, Hostname: d.hostname,
		OSPrettyName: "Pardus ETAP 23.4", EtapVersion: proto.Ptr("23.4"), Kernel: "6.1.0-28-amd64",
		DisplayServer: "x11", Capabilities: []string{"vnc", "pty", "screenshot", "brightness", "volume", "message", "apt", "run_script", "wol", "power_schedule", "logs"},
		BootTime: d.bootTime.UnixMilli(),
	}
}

// background emits telemetry on schedule plus occasional random events.
func (d *device) background(ctx context.Context) {
	for {
		interval := time.Duration(d.config().TelemetrySec) * time.Second
		select {
		case <-ctx.Done():
			return
		case <-d.cfgBump:
			continue
		case <-time.After(interval):
		}
		d.send(d.telemetry())
		d.maybeEvent()
	}
}

func (d *device) maybeEvent() {
	d.mu.Lock()
	roll := d.rng.IntN(100)
	var ev *proto.Event
	switch {
	case roll < 3:
		if d.user != nil {
			ev = &proto.Event{Kind: proto.EventLogout, Message: *d.user + " oturumu kapattı", Data: map[string]any{"user": *d.user}}
			d.user = nil
		} else {
			d.user = proto.Ptr("ogretmen")
			ev = &proto.Event{Kind: proto.EventLogin, Message: "ogretmen oturum açtı", Data: map[string]any{"user": "ogretmen"}}
		}
	case roll < 5:
		kind, verb := proto.EventUSBInsert, "takıldı"
		if d.rng.IntN(2) == 0 {
			kind, verb = proto.EventUSBRemove, "çıkarıldı"
		}
		ev = &proto.Event{Kind: kind, Message: "SanDisk Ultra " + verb, Data: map[string]any{"vendor": "SanDisk", "vendorId": "0781", "productId": "5581"}}
	}
	d.mu.Unlock()
	if ev != nil {
		d.send(ev)
	}
}

func (d *device) telemetry() *proto.Telemetry {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.cpu = min(max(d.cpu+d.rng.NormFloat64()*8, 1), 99)
	used := 1800 + d.rng.Float64()*2500
	up := float64(int64(time.Since(d.bootTime).Seconds()))
	return &proto.Telemetry{
		CPUPct: float64(int(d.cpu*10)) / 10, Load1: float64(int(d.cpu/25*100)) / 100,
		MemUsedMb: float64(int(used)), MemTotalMb: 7836,
		DiskUsedGb: 38.5 + float64(d.idx%20), DiskTotalGb: 117.9,
		TempC: proto.Ptr(float64(40 + d.rng.IntN(25))), UptimeSec: up,
		ActiveUser: d.user, ScreenOn: proto.Ptr(d.user != nil || d.rng.IntN(4) > 0), VolumePct: proto.Ptr(d.volume),
		DisplayServer: proto.Ptr("x11"),
		Net: []proto.NetIface{
			{Iface: "enp1s0", IP: proto.Ptr(fmt.Sprintf("10.%d.%d.%d", 10+d.idx/60000, d.idx/250%250, d.idx%250+2)), MAC: d.macs[0]},
			{Iface: "wlp2s0", IP: nil, MAC: d.macs[1]},
		},
	}
}

func (d *device) inventory(pk proto.Packages) *proto.Inventory {
	up := []proto.Upgradable{}
	if d.idx%3 == 0 {
		up = append(up, proto.Upgradable{Name: "firefox-esr", Current: "128.3.0esr-1~deb12u1", Candidate: "128.4.0esr-1~deb12u1"})
	}
	return &proto.Inventory{
		Hardware: proto.Hardware{
			Vendor: []string{"Vestel", "Arçelik", "Casper"}[d.idx%3], Model: "ETAP 65\" Gen3", Serial: d.serial,
			CPUModel: "Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz", CPUCores: 8, MemTotalMb: 7836, DiskTotalGb: 117.9,
			Resolution: proto.Ptr("3840x2160"),
		},
		Packages: pk, Upgradable: up,
	}
}

// ---------------------------------------------------------------------------
// conn.Handler

func (d *device) OnConnected(ctx context.Context, w *proto.Welcome) {
	d.applyConfig(w.Config)
	d.mu.Lock()
	full := inventory.Full(d.pkgs)
	d.mu.Unlock()
	d.send(d.inventory(full))
	d.send(d.telemetry())
}

func (d *device) OnDisconnected(error) {}

// OnBinary echoes terminal input so the web terminal can be tried without a
// board. Enter starts a new fake prompt.
func (d *device) OnBinary(ctx context.Context, frame []byte) {
	id, data, err := proto.DecodeTunnelFrame(frame)
	if err != nil || len(data) == 0 {
		return
	}
	var out []byte
	switch data[0] {
	case proto.PTYInput:
		out = bytes.ReplaceAll(data[1:], []byte("\r"), []byte("\r\n$ "))
	case proto.PTYResize:
		if cols, rows, err := proto.DecodePTYResize(data); err == nil {
			out = fmt.Appendf(nil, "\r\n[%dx%d]\r\n$ ", cols, rows)
		}
	}
	d.sendTerm(ctx, id, out)
}

func (d *device) sendTerm(ctx context.Context, id string, b []byte) {
	d.mu.Lock()
	c := d.client
	d.mu.Unlock()
	if c == nil || len(b) == 0 {
		return
	}
	if frame, err := proto.EncodeTunnelFrame(id, b); err == nil {
		_ = c.SendBinary(ctx, frame)
	}
}

func (d *device) applyConfig(c proto.AgentConfig) {
	d.mu.Lock()
	d.cfg = c
	client := d.client
	d.mu.Unlock()
	if client != nil {
		client.SetHeartbeat(c.HeartbeatSec)
	}
	select {
	case d.cfgBump <- struct{}{}:
	default:
	}
}

func (d *device) OnMessage(ctx context.Context, m *proto.Message) {
	switch p := m.Payload.(type) {
	case *proto.ConfigUpdate:
		d.applyConfig(p.Config)
	case *proto.TunnelOpen:
		if p.Kind != proto.TunnelPTY {
			d.send(&proto.TunnelReady{SessionID: p.SessionID, OK: false, Error: proto.Ptr("fake_device")})
			return
		}
		d.send(&proto.TunnelReady{SessionID: p.SessionID, OK: true})
		d.sendTerm(ctx, p.SessionID, fmt.Appendf(nil, "fake-fleet terminal (%dx%d): input is echoed\r\n$ ", p.Cols, p.Rows))
	case *proto.Cmd:
		d.mu.Lock()
		dup := d.seen[p.CommandID]
		d.seen[p.CommandID] = true
		d.mu.Unlock()
		d.send(&proto.CmdAck{CommandID: p.CommandID})
		if dup {
			return
		}
		go d.execute(p)
	}
}

func (d *device) execute(c *proto.Cmd) {
	res := &proto.CmdResult{CommandID: c.CommandID, OK: true, ExitCode: proto.Ptr(0), Output: ""}
	fail := func(msg string) {
		res.OK, res.ExitCode, res.Error = false, nil, proto.Ptr(msg)
	}
	if time.Now().UnixMilli() > c.Deadline {
		fail("expired")
		d.send(res)
		return
	}
	args, err := proto.ParseArgs(c.Kind, c.Args)
	if err != nil {
		fail(err.Error())
		d.send(res)
		return
	}
	time.Sleep(time.Duration(300+rand.IntN(1200)) * time.Millisecond)

	var after func()
	switch a := args.(type) {
	case *proto.PowerArgs:
		res.Output = fmt.Sprintf("%s scheduled in %ds\n", c.Kind, a.DelaySec)
		offline := 20 * time.Second
		if c.Kind == proto.KindShutdown {
			offline = 60 * time.Second
		}
		after = func() {
			time.Sleep(time.Second + time.Duration(a.DelaySec)*time.Second)
			d.send(&proto.Event{Kind: proto.EventShutdown, Message: "Tahta kapanıyor: " + c.Kind, Data: nil})
			time.Sleep(200 * time.Millisecond)
			select {
			case d.reboot <- offline:
			default:
			}
		}
	case *proto.ScreenshotArgs:
		// The fake board has no display: thumbnails and full shots both return a tiny PNG.
		png := fakePNG(d.idx)
		if a.Thumb != nil {
			res.Data = map[string]any{"imageBase64": png, "mimeType": "image/png"}
		} else {
			res.Data = map[string]any{"pngBase64": png, "mimeType": "image/png"}
		}
	case *proto.PctArgs:
		if c.Kind == proto.KindSetVolume {
			d.mu.Lock()
			d.volume = float64(a.Pct)
			d.mu.Unlock()
		}
	case *proto.PackagesArgs:
		d.fakeApt(c, a.Packages, c.Kind == proto.KindAptRemove)
		res.Output = fmt.Sprintf("Reading package lists...\n%s: %v\n", c.Kind, a.Packages)
	case *proto.AptUpgradeArgs:
		d.fakeApt(c, nil, false)
		res.Output = "Reading package lists...\n0 upgraded, 0 newly installed, 0 to remove.\n"
	case *proto.RunScriptArgs:
		res.Output = fmt.Sprintf("[fake] ran %s v%d with %s on %s\n", a.ScriptID, a.Version, a.Interpreter, d.hostname)
	case *proto.CollectLogsArgs:
		res.Output = fmt.Sprintf("==== system journal, priority warning+, last %dh ====\n%s %s kernel: fake warning\n",
			a.SinceHours, time.Now().Format(time.RFC3339), d.hostname)
	case *proto.AgentUpdateArgs:
		res.Output = "[fake] would update to " + a.Version + "\n"
	case *proto.SetPowerScheduleArgs:
		d.mu.Lock()
		d.cfg.PowerSchedule = a.Schedule
		d.mu.Unlock()
		res.Output = "power schedule updated\n"
	}
	d.send(res)
	if after != nil {
		after()
	}
}

func (d *device) fakeApt(c *proto.Cmd, pkgs []string, remove bool) {
	for i, pct := range []float64{10, 45, 80} {
		msg := []string{"Downloading", "Unpacking", "Setting up"}[i]
		d.send(&proto.CmdProgress{CommandID: c.CommandID, Pct: pct, Message: fmt.Sprintf("%s %v", msg, pkgs)})
		time.Sleep(time.Duration(200+rand.IntN(500)) * time.Millisecond)
	}
	d.mu.Lock()
	prev := make(inventory.PackageMap, len(d.pkgs))
	for k, v := range d.pkgs {
		prev[k] = v
	}
	for _, p := range pkgs {
		if remove {
			delete(d.pkgs, p)
		} else {
			d.pkgs[p] = fmt.Sprintf("1.%d.0-1", d.rng.IntN(20))
		}
	}
	diff := inventory.Diff(prev, d.pkgs)
	d.mu.Unlock()
	if !inventory.Empty(diff) {
		d.send(d.inventory(diff))
	}
}

// ---------------------------------------------------------------------------

func fakePackages(r *rand.Rand) inventory.PackageMap {
	base := []string{"bash", "coreutils", "firefox-esr", "libreoffice-writer", "libreoffice-calc", "libreoffice-impress",
		"libreoffice-draw", "eta-register", "eta-keyboard", "eta-touchdrv", "pardus-software", "x11vnc", "gnome-screenshot",
		"zenity", "libnotify-bin", "pulseaudio-utils", "network-manager", "openssh-client", "vlc", "gimp", "inkscape",
		"geogebra-classic", "scratch", "python3", "systemd", "lightdm", "xserver-xorg", "cups", "fonts-dejavu-core"}
	m := inventory.PackageMap{}
	for _, p := range base {
		if r.IntN(10) == 0 && !slices.Contains([]string{"bash", "coreutils", "systemd", "python3"}, p) {
			continue
		}
		m[p] = fmt.Sprintf("%d.%d.%d-%d", 1+r.IntN(9), r.IntN(20), r.IntN(10), 1+r.IntN(3))
	}
	return m
}

// fakePNG draws a small gradient with a per-device tint.
func fakePNG(idx int) string {
	const w, h = 160, 90
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	tint := uint8(idx * 37)
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{uint8(x * 255 / w), uint8(y * 255 / h), tint, 255})
		}
	}
	// a white "window" so it looks like a desktop
	for y := 20; y < 60; y++ {
		for x := 30; x < 110; x++ {
			img.Set(x, y, color.RGBA{240, 240, 240, 255})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}
