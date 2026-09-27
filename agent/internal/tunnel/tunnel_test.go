package tunnel

import (
	"context"
	"log/slog"
	"net"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
)

type fakeSender struct {
	mu     sync.Mutex
	msgs   []any
	frames [][]byte
	got    chan struct{}
}

func (f *fakeSender) Send(_ context.Context, p any) error {
	f.mu.Lock()
	f.msgs = append(f.msgs, p)
	f.mu.Unlock()
	f.got <- struct{}{}
	return nil
}

func (f *fakeSender) SendBinary(_ context.Context, b []byte) error {
	f.mu.Lock()
	f.frames = append(f.frames, slices.Clone(b))
	f.mu.Unlock()
	f.got <- struct{}{}
	return nil
}

func (f *fakeSender) wait(t *testing.T) {
	t.Helper()
	select {
	case <-f.got:
	case <-time.After(5 * time.Second):
		t.Fatal("timeout waiting for send")
	}
}

const sid = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7"

func TestTunnelPipesBytes(t *testing.T) {
	agentSide, vncSide := net.Pipe()
	stopped := make(chan struct{})
	fs := &fakeSender{got: make(chan struct{}, 16)}
	m := &Manager{
		Log:    slog.New(slog.DiscardHandler),
		Sender: fs,
		Display: func(context.Context) (*session.Session, error) {
			return &session.Session{Type: "x11", Display: ":0", Greeter: true}, nil
		},
		Notify: func(context.Context, *session.Session, string) {},
		Backend: func(context.Context, *session.Session, bool) (net.Conn, func(), error) {
			return agentSide, func() { close(stopped) }, nil
		},
	}
	ctx := t.Context()
	m.Open(ctx, &proto.TunnelOpen{SessionID: sid, Kind: "vnc", ViewOnly: true})
	fs.wait(t)
	r := fs.msgs[0].(*proto.TunnelReady)
	if !r.OK || r.SessionID != sid || r.Error != nil {
		t.Fatalf("ready %+v", r)
	}

	// VNC -> gateway
	go func() { _, _ = vncSide.Write([]byte("RFB 003.008\n")) }()
	fs.wait(t)
	id, data, err := proto.DecodeTunnelFrame(fs.frames[0])
	if err != nil || id != sid || string(data) != "RFB 003.008\n" {
		t.Fatalf("frame %q %q %v", id, data, err)
	}

	// gateway -> VNC
	in, _ := proto.EncodeTunnelFrame(sid, []byte("hello"))
	go m.HandleFrame(ctx, in)
	buf := make([]byte, 5)
	_ = vncSide.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := vncSide.Read(buf); err != nil || string(buf) != "hello" {
		t.Fatalf("vnc got %q %v", buf, err)
	}

	// VNC server exits -> tunnel.close sent, backend stopped.
	vncSide.Close()
	fs.wait(t)
	c := fs.msgs[1].(*proto.TunnelClose)
	if c.SessionID != sid || c.Reason != "vnc_closed" {
		t.Fatalf("close %+v", c)
	}
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("backend not stopped")
	}
	if m.Count() != 0 {
		t.Fatal("session not removed")
	}
}

func TestTunnelRefusals(t *testing.T) {
	cases := []struct {
		name    string
		sess    *session.Session
		consent bool
		want    string
	}{
		{"wayland", &session.Session{Type: "wayland"}, true, ErrWaylandUnsupported},
		{"no display", nil, true, ErrNoDisplay},
		{"consent denied", &session.Session{Type: "x11", User: "ogretmen"}, false, ErrConsentDenied},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			fs := &fakeSender{got: make(chan struct{}, 4)}
			m := &Manager{
				Log: slog.New(slog.DiscardHandler), Sender: fs,
				Display: func(context.Context) (*session.Session, error) {
					if c.sess == nil {
						return nil, session.ErrNoSession
					}
					return c.sess, nil
				},
				ConsentRequired: func() bool { return true },
				Consent:         func(context.Context, *session.Session) bool { return c.consent },
				Backend: func(context.Context, *session.Session, bool) (net.Conn, func(), error) {
					t.Fatal("backend must not start")
					return nil, nil, nil
				},
			}
			m.Open(t.Context(), &proto.TunnelOpen{SessionID: sid, Kind: "vnc"})
			fs.wait(t)
			r := fs.msgs[0].(*proto.TunnelReady)
			if r.OK || r.Error == nil || *r.Error != c.want {
				t.Fatalf("ready %+v", r)
			}
		})
	}
}

func TestX11VNCArgs(t *testing.T) {
	s := &session.Session{Display: ":0", XAuth: "/home/o/.Xauthority"}
	got := X11VNCArgs("/run/etap-agent-vnc-x/vnc.sock", s, true)
	want := []string{"-unixsock", "/run/etap-agent-vnc-x/vnc.sock", "-rfbport", "0", "-nopw", "-once", "-shared", "-display", ":0",
		"-auth", "/home/o/.Xauthority", "-quiet", "-norc", "-nossl", "-viewonly"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v", got)
	}
}
