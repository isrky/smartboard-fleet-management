package tunnel

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/creack/pty"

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
		Backend: func(context.Context, *session.Session, bool, string, int) (net.Conn, func(), error) {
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
				Backend: func(context.Context, *session.Session, bool, string, int) (net.Conn, func(), error) {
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
	got := X11VNCArgs("/run/etap-agent-vnc-x/vnc.sock", s, true, "", 0)
	want := []string{"-unixsock", "/run/etap-agent-vnc-x/vnc.sock", "-rfbport", "0", "-nopw", "-once", "-shared", "-display", ":0",
		"-auth", "/home/o/.Xauthority", "-quiet", "-norc", "-nossl", "-viewonly"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v", got)
	}
	scaled := X11VNCArgs("/run/etap-agent-vnc-x/vnc.sock", s, false, "1280x720", 0)
	wantScaled := []string{"-unixsock", "/run/etap-agent-vnc-x/vnc.sock", "-rfbport", "0", "-nopw", "-once", "-shared", "-display", ":0",
		"-auth", "/home/o/.Xauthority", "-quiet", "-norc", "-nossl", "-scale", "1280x720"}
	if !slices.Equal(scaled, wantScaled) {
		t.Fatalf("got %v", scaled)
	}
	depths := X11VNCArgs("/run/etap-agent-vnc-x/vnc.sock", s, false, "1280x720", 16)
	wantDepth := []string{"-unixsock", "/run/etap-agent-vnc-x/vnc.sock", "-rfbport", "0", "-nopw", "-once", "-shared", "-display", ":0",
		"-auth", "/home/o/.Xauthority", "-quiet", "-norc", "-nossl", "-scale", "1280x720", "-depth", "16"}
	if !slices.Equal(depths, wantDepth) {
		t.Fatalf("got %v", depths)
	}
}

type fakeTerm struct {
	out    *io.PipeReader // shell output, read by the manager
	outW   *io.PipeWriter
	input  chan []byte
	sizes  chan [2]int
	closed chan struct{}
}

func newFakeTerm() *fakeTerm {
	r, w := io.Pipe()
	return &fakeTerm{out: r, outW: w, input: make(chan []byte, 8), sizes: make(chan [2]int, 8), closed: make(chan struct{})}
}

func (f *fakeTerm) Read(b []byte) (int, error) { return f.out.Read(b) }
func (f *fakeTerm) Write(b []byte) (int, error) {
	f.input <- slices.Clone(b)
	return len(b), nil
}
func (f *fakeTerm) Resize(c, r int) error { f.sizes <- [2]int{c, r}; return nil }
func (f *fakeTerm) Close() error {
	close(f.closed)
	return f.outW.Close()
}

func recv[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(5 * time.Second):
		t.Fatal("timeout")
	}
	panic("unreachable")
}

func TestTerminalTunnel(t *testing.T) {
	term := newFakeTerm()
	fs := &fakeSender{got: make(chan struct{}, 16)}
	sizes := make(chan [2]int, 1)
	m := &Manager{
		Log: slog.New(slog.DiscardHandler), Sender: fs,
		Display: func(context.Context) (*session.Session, error) {
			t.Fatal("terminal must not need a display")
			return nil, nil
		},
		ConsentRequired: func() bool { return true },
		Consent: func(context.Context, *session.Session) bool {
			t.Fatal("terminal must not ask for consent")
			return false
		},
		PTY: func(_ context.Context, cols, rows int) (Terminal, error) {
			sizes <- [2]int{cols, rows}
			return term, nil
		},
	}
	ctx := t.Context()
	m.Open(ctx, &proto.TunnelOpen{SessionID: sid, Kind: proto.TunnelPTY, Cols: 120, Rows: 32})
	fs.wait(t)
	if r := fs.msgs[0].(*proto.TunnelReady); !r.OK {
		t.Fatalf("ready %+v", r)
	}
	if got := recv(t, sizes); got != [2]int{120, 32} {
		t.Fatalf("initial size %v", got)
	}

	// shell output -> gateway, unframed
	go func() { _, _ = term.outW.Write([]byte("root@tahta:~# ")) }()
	fs.wait(t)
	if _, data, _ := proto.DecodeTunnelFrame(fs.frames[0]); string(data) != "root@tahta:~# " {
		t.Fatalf("output %q", data)
	}

	// keystrokes and resize from the browser
	in, _ := proto.EncodeTunnelFrame(sid, []byte{proto.PTYInput, 'l', 's', '\r'})
	m.HandleFrame(ctx, in)
	if got := recv(t, term.input); string(got) != "ls\r" {
		t.Fatalf("input %q", got)
	}
	rs, _ := proto.EncodeTunnelFrame(sid, []byte{proto.PTYResize, 0, 200, 0, 50})
	m.HandleFrame(ctx, rs)
	if got := recv(t, term.sizes); got != [2]int{200, 50} {
		t.Fatalf("resize %v", got)
	}

	// shell exits -> tunnel.close shell_exited
	term.outW.Close()
	fs.wait(t)
	if c := fs.msgs[1].(*proto.TunnelClose); c.Reason != "shell_exited" {
		t.Fatalf("close %+v", c)
	}
	recv(t, term.closed)
	if m.Count() != 0 {
		t.Fatal("session not removed")
	}
}

func TestTerminalRejectsUnknownPayload(t *testing.T) {
	term := newFakeTerm()
	fs := &fakeSender{got: make(chan struct{}, 16)}
	m := &Manager{Log: slog.New(slog.DiscardHandler), Sender: fs,
		PTY: func(context.Context, int, int) (Terminal, error) { return term, nil }}
	m.Open(t.Context(), &proto.TunnelOpen{SessionID: sid, Kind: proto.TunnelPTY})
	fs.wait(t)
	bad, _ := proto.EncodeTunnelFrame(sid, []byte{0x7f, 1})
	m.HandleFrame(t.Context(), bad)
	fs.wait(t)
	if c := fs.msgs[1].(*proto.TunnelClose); c.Reason != "pty_error" {
		t.Fatalf("close %+v", c)
	}
	recv(t, term.closed)
}

func TestTerminalBackendFailure(t *testing.T) {
	fs := &fakeSender{got: make(chan struct{}, 4)}
	m := &Manager{Log: slog.New(slog.DiscardHandler), Sender: fs,
		PTY: func(context.Context, int, int) (Terminal, error) { return nil, errors.New("no bash") }}
	m.Open(t.Context(), &proto.TunnelOpen{SessionID: sid, Kind: proto.TunnelPTY})
	fs.wait(t)
	if r := fs.msgs[0].(*proto.TunnelReady); r.OK || *r.Error != ErrPTYUnavailable {
		t.Fatalf("ready %+v", r)
	}
}

// StartShell against a real PTY, using sh so it runs anywhere.
func TestStartShell(t *testing.T) {
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip("no /bin/sh")
	}
	old := Shell
	Shell = []string{"/bin/sh"}
	defer func() { Shell = old }()

	term, err := StartShell(t.Context(), 100, 30)
	if err != nil {
		t.Fatal(err)
	}
	defer term.Close()
	if err := term.Resize(120, 40); err != nil {
		t.Fatal(err)
	}
	if rows, cols, err := pty.Getsize(term.(*shell).File); err != nil || rows != 40 || cols != 120 {
		t.Fatalf("size %dx%d %v", cols, rows, err)
	}
	if _, err := term.Write([]byte("echo \"term=$TERM home=$HOME\"; exit\n")); err != nil {
		t.Fatal(err)
	}
	out, _ := io.ReadAll(term) // EIO once the shell exits
	if !strings.Contains(string(out), "term=xterm-256color home=/root") {
		t.Fatalf("output %q", out)
	}
}
