package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/smartboard-fleet/agent/internal/fakegw"
	"github.com/smartboard-fleet/agent/internal/proto"
)

func TestFakeFleetSmoke(t *testing.T) {
	gw := fakegw.New(t)
	log := slog.New(slog.DiscardHandler)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	const n = 3
	var wg sync.WaitGroup
	for i := 1; i <= n; i++ {
		d, err := newDevice(ctx, i, t.TempDir(), gw.URL, fakegw.Token, "", log)
		if err != nil {
			t.Fatal(err)
		}
		wg.Add(1)
		go func() { defer wg.Done(); d.run(ctx) }()
	}
	defer wg.Wait()
	defer cancel()

	seen := map[string]bool{}
	for len(seen) < n {
		seen[gw.Next(t, proto.TypeInventory, nil).DeviceID] = true
	}

	dl := time.Now().Add(time.Minute)
	gw.Send("dev_01", fakegw.Cmd("s1", proto.KindScreenshot, `{}`, dl))
	gw.Next(t, proto.TypeCmdAck, fakegw.ForCmd("s1"))
	r := gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("s1")).Msg.Payload.(*proto.CmdResult)
	png, err := base64.StdEncoding.DecodeString(r.Data["pngBase64"].(string))
	if !r.OK || err != nil || !bytes.HasPrefix(png, []byte("\x89PNG")) {
		t.Fatalf("screenshot %+v", r)
	}

	gw.Send("dev_02", fakegw.Cmd("a1", proto.KindAptInstall, `{"packages":["htop"]}`, dl))
	gw.Next(t, proto.TypeCmdProgress, fakegw.ForCmd("a1"))
	gw.Next(t, proto.TypeInventory, func(f fakegw.Frame) bool {
		inv := f.Msg.Payload.(*proto.Inventory)
		return f.DeviceID == "dev_02" && !inv.Packages.Full && len(inv.Packages.Installed) == 1 && inv.Packages.Installed[0].Name == "htop"
	})
	gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("a1"))

	// Reboot: result, then the device drops off and comes back with a boot event.
	gw.Send("dev_03", fakegw.Cmd("r1", proto.KindReboot, `{}`, dl))
	gw.Next(t, proto.TypeCmdResult, fakegw.ForCmd("r1"))
	gw.Next(t, proto.TypeEvent, func(f fakegw.Frame) bool {
		return f.DeviceID == "dev_03" && f.Msg.Payload.(*proto.Event).Kind == proto.EventShutdown
	})
	deadline := time.Now().Add(10 * time.Second)
	for gw.Connected("dev_03") {
		if time.Now().After(deadline) {
			t.Fatal("rebooting fake device stayed connected")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
