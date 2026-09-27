package events

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
)

func mkdev(t *testing.T, root, name string, attrs map[string]string) {
	t.Helper()
	d := filepath.Join(root, name)
	if err := os.MkdirAll(d, 0o755); err != nil {
		t.Fatal(err)
	}
	for k, v := range attrs {
		_ = os.WriteFile(filepath.Join(d, k), []byte(v+"\n"), 0o644)
	}
}

func TestScanAndDiffUSB(t *testing.T) {
	root := t.TempDir()
	mkdev(t, root, "usb1", map[string]string{"idVendor": "1d6b", "idProduct": "0002"})
	mkdev(t, root, "1-1", map[string]string{"idVendor": "0781", "idProduct": "5581", "manufacturer": "SanDisk", "product": "Ultra", "serial": "ABC"})
	mkdev(t, root, "1-1:1.0", map[string]string{"bInterfaceClass": "08"})
	a := ScanUSB(root)
	if len(a) != 1 {
		t.Fatalf("scan %v", a)
	}
	mkdev(t, root, "1-2", map[string]string{"idVendor": "046d", "idProduct": "c52b"})
	_ = os.RemoveAll(filepath.Join(root, "1-1"))
	b := ScanUSB(root)
	added, removed := DiffUSB(a, b)
	if len(added) != 1 || added[0].Path != "1-2" || added[0].Name() != "046d:c52b" {
		t.Fatalf("added %+v", added)
	}
	if len(removed) != 1 || removed[0].Name() != "SanDisk Ultra" {
		t.Fatalf("removed %+v", removed)
	}
}

func TestWatcherEmits(t *testing.T) {
	root := t.TempDir()
	var mu sync.Mutex
	var evs []*proto.Event
	user := ""
	w := &Watcher{
		Log: slog.New(slog.DiscardHandler), USBDir: root, USBInterval: 10 * time.Millisecond, UserPoll: 10 * time.Millisecond,
		Emit: func(e *proto.Event) { mu.Lock(); evs = append(evs, e); mu.Unlock() },
		ActiveUser: func(context.Context) string {
			mu.Lock()
			defer mu.Unlock()
			return user
		},
	}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	time.Sleep(30 * time.Millisecond)
	mkdev(t, root, "2-1", map[string]string{"idVendor": "0781", "idProduct": "5581", "manufacturer": "SanDisk", "product": "Ultra"})
	mu.Lock()
	user = "ogretmen"
	mu.Unlock()
	time.Sleep(60 * time.Millisecond)
	mu.Lock()
	user = ""
	mu.Unlock()
	time.Sleep(60 * time.Millisecond)
	cancel()
	<-done
	kinds := map[string]int{}
	for _, e := range evs {
		kinds[e.Kind]++
	}
	if kinds[proto.EventUSBInsert] != 1 || kinds[proto.EventLogin] != 1 || kinds[proto.EventLogout] != 1 {
		t.Fatalf("events %v", kinds)
	}
}
