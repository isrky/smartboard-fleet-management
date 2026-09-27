// Package tunnel implements remote desktop: on tunnel.open it starts a
// private-socket x11vnc bound to the active X display, connects to it and
// pipes RFB bytes <-> binary WebSocket frames [0x01][uuid][data].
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
)

// Sender delivers frames to the gateway.
type Sender interface {
	Send(ctx context.Context, payload any) error
	SendBinary(ctx context.Context, frame []byte) error
}

// Backend starts a VNC server for a session and returns a connection to it
// plus a stop function. Replaceable in tests.
type Backend func(ctx context.Context, s *session.Session, viewOnly bool) (net.Conn, func(), error)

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

	mu       sync.Mutex
	sessions map[string]*tsession
}

type tsession struct {
	id   string
	conn net.Conn
	stop func()
	sess *session.Session
	once sync.Once
}

// NewManager returns a Manager using x11vnc, zenity and notify-send.
func NewManager(log *slog.Logger, sender Sender, consent func() bool) *Manager {
	return &Manager{
		Log: log, Sender: sender, Display: session.ActiveOrGreeter, ConsentRequired: consent,
		Backend: X11VNC,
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
	log := m.Log.With("sessionId", id, "viewOnly", o.ViewOnly)

	s, err := m.Display(ctx)
	if err != nil {
		log.Info("tunnel refused: no display", "err", err)
		m.ready(ctx, id, ErrNoDisplay)
		return
	}
	if s.Type == "wayland" {
		m.ready(ctx, id, ErrWaylandUnsupported)
		return
	}
	if m.ConsentRequired != nil && m.ConsentRequired() && !s.Greeter {
		consent := m.Consent
		if consent == nil {
			consent = askConsent
		}
		if !consent(ctx, s) {
			log.Info("remote desktop consent denied")
			m.ready(ctx, id, ErrConsentDenied)
			return
		}
	}
	conn, stop, err := m.Backend(ctx, s, o.ViewOnly)
	if err != nil {
		log.Warn("vnc backend failed", "err", err)
		m.ready(ctx, id, ErrVNCUnavailable)
		return
	}
	ts := &tsession{id: id, conn: conn, stop: stop, sess: s}
	m.mu.Lock()
	if m.sessions == nil {
		m.sessions = map[string]*tsession{}
	}
	m.sessions[id] = ts
	m.mu.Unlock()

	m.ready(ctx, id, "")
	log.Info("remote desktop tunnel open")
	m.notify(ctx, s, "Uzaktan destek bağlandı")

	buf := make([]byte, 32<<10)
	for {
		n, err := conn.Read(buf)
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
			reason := "vnc_closed"
			if !errors.Is(err, io.EOF) && !errors.Is(err, net.ErrClosed) {
				reason = "vnc_error"
			}
			m.Close(ctx, id, reason, true)
			return
		}
	}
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
	_ = ts.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if _, err := ts.conn.Write(data); err != nil {
		m.Close(ctx, id, "vnc_error", true)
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
		ts.conn.Close()
		if ts.stop != nil {
			ts.stop()
		}
		m.Log.Info("remote desktop tunnel closed", "sessionId", id, "reason", reason)
		if notifyGateway {
			_ = m.Sender.Send(ctx, &proto.TunnelClose{SessionID: id, Reason: reason})
		}
		m.notify(context.WithoutCancel(ctx), ts.sess, "Uzaktan destek sonlandı")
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
func X11VNCArgs(sock string, s *session.Session, viewOnly bool) []string {
	auth := s.XAuth
	if auth == "" {
		auth = "guess"
	}
	args := []string{"-unixsock", sock, "-rfbport", "0", "-nopw", "-once", "-shared",
		"-display", s.Display, "-auth", auth, "-quiet", "-norc", "-nossl"}
	if viewOnly {
		args = append(args, "-viewonly")
	}
	return args
}

// X11VNC starts x11vnc (as root, reading the session's X authority) on a
// private unix socket and returns the first successful connection to it.
// With -once, x11vnc exits when that connection closes.
func X11VNC(ctx context.Context, s *session.Session, viewOnly bool) (net.Conn, func(), error) {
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
	cmd := exec.Command("x11vnc", X11VNCArgs(sock, s, viewOnly)...)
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
