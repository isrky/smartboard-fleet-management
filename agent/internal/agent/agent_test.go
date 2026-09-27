package agent

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/smartboard-fleet/agent/internal/enroll"
	"github.com/smartboard-fleet/agent/internal/fakegw"
	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/state"
)

// End to end: enroll over HTTP, handshake, initial frames, command
// lifecycle (idempotency, deadline, bad args, signature refusal, reboot
// ordering), tunnel refusal and config.update — against an in-process fake
// web app + gateway that strictly validates every frame.
func TestAgentEndToEnd(t *testing.T) {
	gw := fakegw.New(t)
	dir := t.TempDir()
	store, err := state.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := enroll.Enroll(t.Context(), nil, gw.URL, "wrong", LocalDevice()); err == nil {
		t.Fatal("enrollment with bad token succeeded")
	}
	res, err := enroll.Enroll(t.Context(), nil, gw.URL, fakegw.Token, LocalDevice())
	if err != nil {
		t.Fatal(err)
	}
	if err := enroll.Save(store, res); err != nil {
		t.Fatal(err)
	}
	dev := res.Response.DeviceID

	var mu sync.Mutex
	var powerActions []string
	powered := make(chan struct{}, 1)
	a := New(FileConfig{StateDir: dir}, slog.New(slog.DiscardHandler), store, Hooks{
		PowerAction: func(_ context.Context, action string) error {
			mu.Lock()
			powerActions = append(powerActions, action)
			mu.Unlock()
			powered <- struct{}{}
			return nil
		},
		SetWake:         func(context.Context, time.Time) error { return nil },
		Restart:         func(context.Context) error { return nil },
		DisableWatchers: true,
	})
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- a.Run(ctx) }()
	defer func() {
		cancel()
		<-done
	}()

	hello := gw.Next(t, proto.TypeHello, nil).Msg.Payload.(*proto.Hello)
	if hello.AgentVersion == "" || hello.Hostname == "" || hello.BootTime == 0 {
		t.Fatalf("hello %+v", hello)
	}
	gw.Next(t, proto.TypeEvent, fakegw.EventKind(proto.EventBoot)) // queued offline, flushed after welcome
	inv := gw.Next(t, proto.TypeInventory, nil).Msg.Payload.(*proto.Inventory)
	if !inv.Packages.Full || inv.Hardware.CPUCores < 1 {
		t.Fatalf("inventory %+v", inv)
	}
	tel := gw.Next(t, proto.TypeTelemetry, nil).Msg.Payload.(*proto.Telemetry)
	if tel.MemTotalMb <= 0 || tel.UptimeSec <= 0 {
		t.Fatalf("telemetry %+v", tel)
	}
	gw.Next(t, proto.TypeHeartbeat, nil)

	dl := time.Now().Add(time.Minute)
	sched := `{"schedule":{"enabled":true,"timezone":"Europe/Istanbul","days":[{"weekday":1,"on":"08:00","off":"17:30"}],"holidays":["2026-10-29"]}}`
	gw.Send(dev, fakegw.Cmd("c1", proto.KindSetPowerSchedule, sched, dl))
	gw.Next(t, proto.TypeCmdAck, fakegw.ForCmd("c1"))
	r := gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("c1")).Msg.Payload.(*proto.CmdResult)
	if !r.OK {
		t.Fatalf("set_power_schedule: %+v", r)
	}
	if ps := store.Get().Config.PowerSchedule; ps == nil || !ps.Enabled || ps.Days[0].Off == nil || *ps.Days[0].Off != "17:30" {
		t.Fatalf("schedule not persisted: %+v", ps)
	}

	// Duplicate -> ack only. Then c2 (expired); its result must be the next
	// cmd.result we see, proving c1 produced no second result.
	gw.Send(dev, fakegw.Cmd("c1", proto.KindSetPowerSchedule, sched, dl))
	gw.Next(t, proto.TypeCmdAck, fakegw.ForCmd("c1"))
	gw.Send(dev, fakegw.Cmd("c2", proto.KindCollectLogs, `{}`, time.Now().Add(-time.Second)))
	r = gw.Next(t, proto.TypeCmdResult, nil).Msg.Payload.(*proto.CmdResult)
	if r.CommandID != "c2" || r.OK || r.Error == nil || *r.Error != "expired" {
		t.Fatalf("expected expired c2, got %+v", r)
	}

	gw.Send(dev, fakegw.Cmd("c3", proto.KindSetVolume, `{"pct":500}`, dl))
	r = gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("c3")).Msg.Payload.(*proto.CmdResult)
	if r.OK || r.Error == nil {
		t.Fatalf("bad args: %+v", r)
	}

	gw.Send(dev, fakegw.Cmd("c4", proto.KindRunScript, `{"scriptId":"s","version":1,"interpreter":"bash","body":"id","sha256":"`+strings.Repeat("0", 64)+`","signature":"x"}`, dl))
	r = gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("c4")).Msg.Payload.(*proto.CmdResult)
	if r.OK || !strings.Contains(*r.Error, "rejected") {
		t.Fatalf("unsigned script: %+v", r)
	}

	// Reboot: result first, then shutdown event + power action.
	gw.Send(dev, fakegw.Cmd("c5", proto.KindReboot, `{"delaySec":0}`, dl))
	r = gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("c5")).Msg.Payload.(*proto.CmdResult)
	if !r.OK {
		t.Fatalf("reboot: %+v", r)
	}
	gw.Next(t, proto.TypeEvent, fakegw.EventKind(proto.EventShutdown))
	select {
	case <-powered:
	case <-time.After(10 * time.Second):
		t.Fatal("power action not performed")
	}
	mu.Lock()
	if len(powerActions) != 1 || powerActions[0] != "reboot" {
		t.Fatalf("power actions %v", powerActions)
	}
	mu.Unlock()

	// No X display in CI: tunnel.open must still be answered.
	const sid = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7"
	gw.Send(dev, &proto.TunnelOpen{SessionID: sid, Kind: "vnc", ViewOnly: true})
	if tr := gw.Next(t, proto.TypeTunnelReady, nil).Msg.Payload.(*proto.TunnelReady); tr.SessionID != sid {
		t.Fatalf("tunnel.ready %+v", tr)
	}

	gw.Send(dev, &proto.ConfigUpdate{Config: proto.AgentConfig{HeartbeatSec: 5, TelemetrySec: 7, InventorySec: 3600, RemoteConsentRequired: true}})
	deadline := time.Now().Add(5 * time.Second)
	for store.Get().Config.TelemetrySec != 7 {
		if time.Now().After(deadline) {
			t.Fatal("config.update not applied")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
