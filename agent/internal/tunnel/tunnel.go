// Package tunnel implements remote desktop and the web terminal. On
// tunnel.open it starts either a private-socket x11vnc bound to the active X
// display (kind "vnc") or a root shell on a pseudo-terminal (kind "pty"), and
// pipes its bytes <-> binary WebSocket frames [0x01][uuid][data].
package tunnel

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
)

// Error codes reported in tunnel.ready.error.
const (
	ErrWaylandUnsupported = "wayland_unsupported"
	ErrNoDisplay          = "no_display"
	ErrConsentDenied      = "consent_denied"
	ErrVNCUnavailable     = "vnc_unavailable"
	ErrPTYUnavailable     = "pty_unavailable"
)

// Sender delivers frames to the gateway.
type Sender interface {
	Send(ctx context.Context, payload any) error
	SendBinary(ctx context.Context, frame []byte) error
}

// Backend starts a VNC server for a session and returns a connection to it
// plus a stop function. `scale` is a "WxH" framebuffer downscale ("" = native);
// `depth` is the framebuffer colour depth (0 = the board's default).
// Replaceable in tests.
type Backend func(ctx context.Context, s *session.Session, viewOnly bool, scale string, depth int) (net.Conn, func(), error)

// Manager tracks open tunnel sessions.
type Manager struct {
	Log     *slog.Logger
	Sender  Sender
	Display func(ctx context.Context) (*session.Session, error)
	// ConsentRequired reports config.remoteConsentRequired.
	ConsentRequired func() bool
	// Consent asks the user; nil uses a zenity dialog.
	Consent func(ctx context.Context, s *session.Session) bool
	// Notify shows an indicator to the user; nil uses notify-send.
	Notify  func(ctx context.Context, s *session.Session, body string)
	Backend Backend
	// PTY starts the web terminal shell. Replaceable in tests.
	PTY PTYBackend

	mu       sync.Mutex
	sessions map[string]*tsession
}

type tsession struct {
	id   string
	kind string
	// out is read and sent to the gateway until it fails.
	out io.Reader
	// in handles one inbound frame's data; it must not block for long, as it
	// runs on the gateway read loop.
	in   func(data []byte) error
	stop func()
	sess *session.Session // nil for pty
	once sync.Once
}

// NewManager returns a Manager using x11vnc, zenity and notify-send.
func NewManager(log *slog.Logger, sender Sender, consent func() bool) *Manager {
	return &Manager{
		Log: log, Sender: sender, Display: session.ActiveOrGreeter, ConsentRequired: consent,
		Backend: X11VNC, PTY: StartShell,
	}
}

// Open handles tunnel.open asynchronously; it always answers tunnel.ready.
func (m *Manager) Open(ctx context.Context, o *proto.TunnelOpen) {
	go m.open(ctx, o)
}

func (m *Manager) ready(ctx context.Context, id string, errCode string) {
	r := &proto.TunnelReady{SessionID: id, OK: errCode == ""}
	if errCode != "" {
		r.Error = proto.Ptr(errCode)
	}
	if err := m.Sender.Send(ctx, r); err != nil {
		m.Log.Warn("tunnel.ready not sent", "sessionId", id, "err", err)
	}
}

func (m *Manager) open(ctx context.Context, o *proto.TunnelOpen) {
	id := strings.ToLower(o.SessionID)
	m.Close(ctx, id, "", false) // replace a stale session with the same id
	log := m.Log.With("sessionId", id, "kind", o.Kind)

	var ts *tsession
	var errCode string
	if o.Kind == proto.TunnelPTY {
		ts, errCode = m.openPTY(ctx, log, o)
	} else {
		ts, errCode = m.openVNC(ctx, log, o)
	}
	if ts == nil {
		m.ready(ctx, id, errCode)
		return
	}
	ts.id = id
	ts.kind = o.Kind
	m.mu.Lock()
	if m.sessions == nil {
		m.sessions = map[string]*tsession{}
	}
	m.sessions[id] = ts
	m.mu.Unlock()

	m.ready(ctx, id, "")
	log.Info("tunnel open", "viewOnly", o.ViewOnly)
	if ts.sess != nil {
		m.notify(ctx, ts.sess, "Uzaktan destek bağlandı")
	}

	buf := make([]byte, 32<<10)
	for {
		n, err := ts.out.Read(buf)
		if n > 0 {
			frame, ferr := proto.EncodeTunnelFrame(id, buf[:n])
			if ferr == nil {
				ferr = m.Sender.SendBinary(ctx, frame)
			}
			if ferr != nil {
				log.Info("tunnel send failed", "err", ferr)
				m.Close(ctx, id, "agent_disconnected", false)
				return
			}
		}
		if err != nil {
			m.Close(ctx, id, closeReason(ts.kind, err), true)
			return
		}
	}
}

func closeReason(kind string, err error) string {
	if kind == proto.TunnelPTY {
		// Reading a PTY master whose shell has exited fails with EIO.
		if errors.Is(err, io.EOF) || errors.Is(err, syscall.EIO) || errors.Is(err, os.ErrClosed) {
			return "shell_exited"
		}
		return "pty_error"
	}
	if errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) {
		return "vnc_closed"
	}
	return "vnc_error"
}

func (m *Manager) openVNC(ctx context.Context, log *slog.Logger, o *proto.TunnelOpen) (*tsession, string) {
	s, err := m.Display(ctx)
	if err != nil {
		log.Info("tunnel refused: no display", "err", err)
		return nil, ErrNoDisplay
	}
	if s.Type == "wayland" {
		return nil, ErrWaylandUnsupported
	}
	if m.ConsentRequired != nil && m.ConsentRequired() && !s.Greeter {
		consent := m.Consent
		if consent == nil {
			consent = askConsent
		}
		if !consent(ctx, s) {
			log.Info("remote desktop consent denied")
			return nil, ErrConsentDenied
		}
	}
	conn, stop, err := m.Backend(ctx, s, o.ViewOnly, o.Scale, o.Depth)
	if err != nil {
		log.Warn("vnc backend failed", "err", err)
		return nil, ErrVNCUnavailable
	}
	in := func(data []byte) error {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		_, err := conn.Write(data)
		return err
	}
	return &tsession{out: conn, in: in, sess: s, stop: func() {
		conn.Close()
		if stop != nil {
			stop()
		}
	}}, ""
}

// openPTY starts a root shell. By design there is no consent prompt or
// on-screen indicator: the console restricts it to superadmins and audits it.
func (m *Manager) openPTY(ctx context.Context, log *slog.Logger, o *proto.TunnelOpen) (*tsession, string) {
	cols, rows := o.Cols, o.Rows
	if cols == 0 || rows == 0 {
		cols, rows = 80, 24
	}
	t, err := m.PTY(ctx, cols, rows)
	if err != nil {
		log.Warn("pty backend failed", "err", err)
		return nil, ErrPTYUnavailable
	}
	w := newPTYWriter(t)
	return &tsession{out: t, in: w.handle, stop: func() {
		w.close()
		t.Close()
	}}, ""
}

// HandleFrame routes an inbound binary frame to its session.
func (m *Manager) HandleFrame(ctx context.Context, frame []byte) {
	id, data, err := proto.DecodeTunnelFrame(frame)
	if err != nil {
		m.Log.Debug("bad tunnel frame", "err", err)
		return
	}
	m.mu.Lock()
	ts := m.sessions[id]
	m.mu.Unlock()
	if ts == nil {
		return
	}
	if err := ts.in(data); err != nil {
		reason := "vnc_error"
		if ts.kind == proto.TunnelPTY {
			reason = "pty_error"
		}
		m.Log.Info("tunnel input failed", "sessionId", id, "err", err)
		m.Close(ctx, id, reason, true)
	}
}

// Close tears a session down. If notifyGateway, a tunnel.close is sent.
func (m *Manager) Close(ctx context.Context, id, reason string, notifyGateway bool) {
	id = strings.ToLower(id)
	m.mu.Lock()
	ts := m.sessions[id]
	delete(m.sessions, id)
	m.mu.Unlock()
	if ts == nil {
		return
	}
	ts.once.Do(func() {
		ts.stop()
		m.Log.Info("tunnel closed", "sessionId", id, "kind", ts.kind, "reason", reason)
		if notifyGateway {
			_ = m.Sender.Send(ctx, &proto.TunnelClose{SessionID: id, Reason: reason})
		}
		if ts.sess != nil {
			m.notify(context.WithoutCancel(ctx), ts.sess, "Uzaktan destek sonlandı")
		}
	})
}

// CloseAll closes every session (e.g. when the gateway socket drops).
func (m *Manager) CloseAll(ctx context.Context, reason string) {
	m.mu.Lock()
	ids := make([]string, 0, len(m.sessions))
	for id := range m.sessions {
		ids = append(ids, id)
	}
	m.mu.Unlock()
	for _, id := range ids {
		m.Close(ctx, id, reason, false)
	}
}

// Count returns the number of open sessions.
func (m *Manager) Count() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.sessions)
}

func (m *Manager) notify(ctx context.Context, s *session.Session, body string) {
	if m.Notify != nil {
		m.Notify(ctx, s, body)
		return
	}
	if s == nil || s.Greeter {
		return
	}
	if err := s.Notify(ctx, "Uzaktan destek", body, "normal", 5*time.Second); err != nil {
		m.Log.Debug("tunnel notification failed", "err", err)
	}
}

func askConsent(ctx context.Context, s *session.Session) bool {
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	err := s.Command(ctx, "zenity", "--question", "--title", "Uzaktan destek",
		"--text", "BT yöneticisi bu tahtaya uzaktan bağlanmak istiyor.\nİzin veriyor musunuz?",
		"--ok-label", "İzin ver", "--cancel-label", "Reddet", "--timeout", "30").Run()
	return err == nil
}

// X11VNCArgs builds the x11vnc command line. x11vnc listens only on a unix
// socket inside a root-only directory (TCP disabled with -rfbport 0), so no
// other local user can race the agent to the unauthenticated (-nopw) server.
// A non-empty scale downsamples the framebuffer on the server (e.g. "1280x720")
// to cut bandwidth and encoding CPU on a slow link. A non-zero depth (8, 16, 24,
// 32) makes x11vnc convert the framebuffer before encoding, which cuts work on
// boards whose CPU, not their link, is the bottleneck.
func X11VNCArgs(sock string, s *session.Session, viewOnly bool, scale string, depth int) []string {
	auth := s.XAuth
	if auth == "" {
		auth = "guess"
	}
	args := []string{"-unixsock", sock, "-rfbport", "0", "-nopw", "-once", "-shared",
		"-display", s.Display, "-auth", auth, "-quiet", "-norc", "-nossl"}
	if scale != "" {
		args = append(args, "-scale", scale)
	}
	if depth != 0 {
		args = append(args, "-depth", strconv.Itoa(depth))
	}
	if viewOnly {
		args = append(args, "-viewonly")
	}
	return args
}

// X11VNC starts x11vnc (as root, reading the session's X authority) on a
// private unix socket and returns the first successful connection to it.
// With -once, x11vnc exits when that connection closes.
func X11VNC(ctx context.Context, s *session.Session, viewOnly bool, scale string, depth int) (net.Conn, func(), error) {
	if _, err := exec.LookPath("x11vnc"); err != nil {
		return nil, nil, errors.New("x11vnc is not installed")
	}
	base := "/run"
	if f, err := os.Stat(base); err != nil || !f.IsDir() {
		base = os.TempDir()
	}
	dir, err := os.MkdirTemp(base, "etap-agent-vnc-") // created 0700
	if err != nil {
		return nil, nil, err
	}
	sock := filepath.Join(dir, "vnc.sock")
	cmd := exec.Command("x11vnc", X11VNCArgs(sock, s, viewOnly, scale, depth)...)
	cmd.Env = []string{"PATH=" + session.PathEnv, "HOME=/root", "DISPLAY=" + s.Display}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		_ = os.RemoveAll(dir)
		return nil, nil, err
	}
	exited := make(chan struct{})
	go func() { _ = cmd.Wait(); close(exited) }()
	stop := func() {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
		select {
		case <-exited:
		case <-time.After(3 * time.Second):
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
		_ = os.RemoveAll(dir)
	}
	deadline := time.Now().Add(15 * time.Second)
	for {
		// Do not probe separately: with -once the first connection is the session.
		c, err := net.DialTimeout("unix", sock, time.Second)
		if err == nil {
			return c, stop, nil
		}
		select {
		case <-exited:
			_ = os.RemoveAll(dir)
			return nil, nil, fmt.Errorf("x11vnc exited before accepting connections")
		case <-ctx.Done():
			stop()
			return nil, nil, ctx.Err()
		case <-time.After(150 * time.Millisecond):
		}
		if time.Now().After(deadline) {
			stop()
			return nil, nil, fmt.Errorf("x11vnc did not listen on %s", sock)
		}
	}
}
