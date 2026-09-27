package conn

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/smartboard-fleet/agent/internal/proto"
)

func TestBackoffBounds(t *testing.T) {
	b := Backoff{Min: time.Second, Max: 5 * time.Minute}
	wantCaps := []time.Duration{1, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300}
	for i, w := range wantCaps {
		if got := b.Cap(i); got != w*time.Second {
			t.Errorf("Cap(%d) = %v, want %v", i, got, w*time.Second)
		}
	}
	if b.Cap(10000) != 5*time.Minute {
		t.Fatal("cap overflow for huge attempt")
	}
	for attempt := range 30 {
		c := b.Cap(attempt)
		var sawLow bool
		for range 200 {
			d := b.Delay(attempt)
			if d < 0 || d > c {
				t.Fatalf("Delay(%d) = %v outside [0, %v]", attempt, d, c)
			}
			if d < c/2 {
				sawLow = true
			}
		}
		if !sawLow {
			t.Fatalf("attempt %d: no jitter observed", attempt)
		}
	}
	f := DefaultBackoff
	for range 1000 {
		if d := f.Delay(0); d < 250*time.Millisecond || d > time.Second {
			t.Fatalf("floored delay %v", d)
		}
	}
}

func TestOutboxBoundedPersistence(t *testing.T) {
	path := filepath.Join(t.TempDir(), "outbox.jsonl")
	o, err := OpenOutbox(path, 500)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 1234 {
		if err := o.Push(fmt.Appendf(nil, `{"n":%d}`, i)); err != nil {
			t.Fatal(err)
		}
	}
	if o.Len() != 500 {
		t.Fatalf("len %d", o.Len())
	}
	o2, err := OpenOutbox(path, 500)
	if err != nil {
		t.Fatal(err)
	}
	if o2.Len() != 500 {
		t.Fatalf("reloaded len %d", o2.Len())
	}
	var got []string
	failAt := 100
	n, err := o2.Drain(func(b []byte) error {
		if len(got) == failAt {
			return fmt.Errorf("boom")
		}
		got = append(got, string(b))
		return nil
	})
	if err == nil || n != failAt {
		t.Fatalf("drain n=%d err=%v", n, err)
	}
	if got[0] != `{"n":734}` || got[99] != `{"n":833}` {
		t.Fatalf("wrong order/eviction: first=%s last=%s", got[0], got[99])
	}
	// Remaining 400 persisted; a fresh open continues where we stopped.
	o3, _ := OpenOutbox(path, 500)
	if o3.Len() != 400 {
		t.Fatalf("after partial drain len %d", o3.Len())
	}
	got = nil
	if _, err := o3.Drain(func(b []byte) error { got = append(got, string(b)); return nil }); err != nil {
		t.Fatal(err)
	}
	if len(got) != 400 || got[0] != `{"n":834}` || got[399] != `{"n":1233}` {
		t.Fatalf("unexpected drain %d %s %s", len(got), got[0], got[len(got)-1])
	}
	o4, _ := OpenOutbox(path, 500)
	if o4.Len() != 0 {
		t.Fatalf("outbox not empty after drain: %d", o4.Len())
	}
}

func TestNormalizeURL(t *testing.T) {
	cases := map[string]string{
		"ws://localhost:8787/agent":   "ws://localhost:8787/agent",
		"ws://localhost:8787":         "ws://localhost:8787/agent",
		"https://gw.example.org/":     "wss://gw.example.org/agent",
		"wss://gw.example.org/custom": "wss://gw.example.org/custom",
	}
	for in, want := range cases {
		got, err := NormalizeURL(in)
		if err != nil || got != want {
			t.Errorf("NormalizeURL(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := NormalizeURL("ftp://x"); err == nil {
		t.Error("ftp accepted")
	}
}

// fakeGateway implements the challenge/auth/welcome handshake.
type fakeGateway struct {
	t        *testing.T
	pub      ed25519.PublicKey
	deviceID string

	mu       sync.Mutex
	received []*proto.Message
	conns    int
	gotFrame chan *proto.Message
	kick     chan struct{} // close current connection when signalled
}

func (g *fakeGateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ctx := r.Context()
	g.mu.Lock()
	g.conns++
	nconn := g.conns
	g.mu.Unlock()

	nonceRaw := make([]byte, 32)
	_, _ = rand.Read(nonceRaw)
	nonce := base64.StdEncoding.EncodeToString(nonceRaw)
	send := func(p any) {
		b, _ := proto.Encode(p)
		_ = ws.Write(ctx, websocket.MessageText, b)
	}
	send(&proto.Challenge{Nonce: nonce})
	_, data, err := ws.Read(ctx)
	if err != nil {
		return
	}
	m, err := proto.DecodeStrict(data)
	if err != nil {
		g.t.Errorf("gateway: bad auth frame: %v", err)
		return
	}
	auth := m.Payload.(*proto.Auth)
	sig, _ := base64.StdEncoding.DecodeString(auth.Signature)
	if auth.DeviceID != g.deviceID || !ed25519.Verify(g.pub, []byte(proto.AuthMessage(nonce, auth.DeviceID)), sig) {
		send(&proto.Error{Code: "auth_failed", Message: "signature mismatch"})
		ws.Close(CloseAuthFailed, "auth failed")
		return
	}
	send(&proto.Welcome{ServerTime: time.Now().UnixMilli(), Config: proto.AgentConfig{
		HeartbeatSec: 1, TelemetrySec: 60, InventorySec: 3600, SigningPublicKey: "",
	}})
	if nconn == 1 {
		send(&proto.Cmd{CommandID: "cmd_1", Kind: proto.KindScreenshot, Args: []byte(`{}`), Deadline: time.Now().Add(time.Minute).UnixMilli()})
	}
	go func() {
		select {
		case <-g.kick:
			ws.Close(CloseReplaced, "replaced")
		case <-ctx.Done():
		}
	}()
	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			return
		}
		m, err := proto.DecodeStrict(data)
		if err != nil {
			g.t.Errorf("gateway: agent sent invalid frame: %v: %s", err, data)
			continue
		}
		g.mu.Lock()
		g.received = append(g.received, m)
		g.mu.Unlock()
		g.gotFrame <- m
	}
}

type testHandler struct {
	connected    chan *proto.Welcome
	messages     chan *proto.Message
	disconnected chan error
}

func (h *testHandler) OnConnected(_ context.Context, w *proto.Welcome) { h.connected <- w }
func (h *testHandler) OnMessage(_ context.Context, m *proto.Message)   { h.messages <- m }
func (h *testHandler) OnBinary(context.Context, []byte)                {}
func (h *testHandler) OnDisconnected(err error)                        { h.disconnected <- err }

func TestClientHandshakeOutboxAndReconnect(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	gw := &fakeGateway{t: t, pub: pub, deviceID: "dev_01", gotFrame: make(chan *proto.Message, 100), kick: make(chan struct{})}
	srv := httptest.NewServer(gw)
	defer srv.Close()

	outbox, _ := OpenOutbox(filepath.Join(t.TempDir(), "outbox.jsonl"), 500)
	h := &testHandler{connected: make(chan *proto.Welcome, 4), messages: make(chan *proto.Message, 16), disconnected: make(chan error, 4)}
	u, _ := NormalizeURL(strings.Replace(srv.URL, "http://", "ws://", 1))
	c := New(Config{
		URL: u, DeviceID: "dev_01", Key: priv, Handler: h, Outbox: outbox,
		Hello: func() *proto.Hello {
			return &proto.Hello{AgentVersion: "test", Hostname: "h", OSPrettyName: "os", Kernel: "k", DisplayServer: "none", BootTime: 1}
		},
		Uptime:  func() float64 { return 42 },
		Backoff: Backoff{Min: 10 * time.Millisecond, Max: 50 * time.Millisecond},
		Logger:  slog.New(slog.DiscardHandler),
	})

	// Queued while offline: telemetry + event go to the outbox, hello-type frames do not.
	if err := c.Send(t.Context(), &proto.Event{Kind: proto.EventBoot, Message: "boot"}); err != nil {
		t.Fatal(err)
	}
	if err := c.Send(t.Context(), &proto.CmdAck{CommandID: "x"}); err != ErrOffline {
		t.Fatalf("ack while offline: %v", err)
	}
	if outbox.Len() != 1 {
		t.Fatalf("outbox len %d", outbox.Len())
	}

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- c.Run(ctx) }()

	expect := func(typ string) *proto.Message {
		t.Helper()
		select {
		case m := <-gw.gotFrame:
			if m.Type != typ {
				t.Fatalf("got %s, want %s", m.Type, typ)
			}
			return m
		case <-time.After(5 * time.Second):
			t.Fatalf("timeout waiting for %s", typ)
		}
		return nil
	}
	expect(proto.TypeHello)
	if ev := expect(proto.TypeEvent).Payload.(*proto.Event); ev.Kind != proto.EventBoot {
		t.Fatalf("flushed event %+v", ev)
	}
	select {
	case w := <-h.connected:
		if w.Config.HeartbeatSec != 1 {
			t.Fatal("bad welcome")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("OnConnected not called")
	}
	select {
	case m := <-h.messages:
		if m.Type != proto.TypeCmd {
			t.Fatalf("handler got %s", m.Type)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("cmd not delivered")
	}
	if !c.Connected() {
		t.Fatal("not connected")
	}
	if err := c.Send(t.Context(), &proto.CmdAck{CommandID: "cmd_1"}); err != nil {
		t.Fatal(err)
	}
	expect(proto.TypeCmdAck)
	if hb := expect(proto.TypeHeartbeat).Payload.(*proto.Heartbeat); hb.UptimeSec != 42 {
		t.Fatalf("heartbeat %+v", hb)
	}

	// Server drops us (4002); the client must reconnect and handshake again.
	gw.kick <- struct{}{}
	select {
	case <-h.disconnected:
	case <-time.After(5 * time.Second):
		t.Fatal("no disconnect callback")
	}
	expect(proto.TypeHello)
	gw.mu.Lock()
	conns := gw.conns
	gw.mu.Unlock()
	if conns != 2 {
		t.Fatalf("gateway saw %d connections", conns)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not stop")
	}
}

func TestClientAuthFailureBacksOff(t *testing.T) {
	pub, _, _ := ed25519.GenerateKey(nil)
	_, wrong, _ := ed25519.GenerateKey(nil)
	gw := &fakeGateway{t: t, pub: pub, deviceID: "dev_01", gotFrame: make(chan *proto.Message, 100), kick: make(chan struct{})}
	srv := httptest.NewServer(gw)
	defer srv.Close()
	h := &testHandler{connected: make(chan *proto.Welcome, 4), messages: make(chan *proto.Message, 16), disconnected: make(chan error, 4)}
	c := New(Config{
		URL: strings.Replace(srv.URL, "http://", "ws://", 1) + "/agent", DeviceID: "dev_01", Key: wrong, Handler: h,
		Backoff: Backoff{Min: 5 * time.Millisecond, Max: 20 * time.Millisecond}, Logger: slog.New(slog.DiscardHandler),
	})
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	_ = c.Run(ctx)
	select {
	case <-h.connected:
		t.Fatal("connected with wrong key")
	default:
	}
	gw.mu.Lock()
	defer gw.mu.Unlock()
	if gw.conns < 2 {
		t.Fatalf("expected retries, got %d connections", gw.conns)
	}
}
