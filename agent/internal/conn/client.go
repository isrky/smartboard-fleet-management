// Package conn maintains the outbound WebSocket connection to the gateway:
// challenge/auth/welcome handshake, reconnect with backoff, heartbeats and an
// on-disk outbox for frames produced while offline.
package conn

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/smartboard-fleet/agent/internal/proto"
)

// Close codes used by the gateway.
const (
	CloseNoAuth     = 4000
	CloseAuthFailed = 4001
	CloseReplaced   = 4002
)

// ErrOffline is returned by Send for non-queueable frames while disconnected.
var ErrOffline = errors.New("not connected")

// Handler receives connection lifecycle callbacks and inbound frames.
type Handler interface {
	// OnConnected runs in its own goroutine after welcome, hello and the
	// outbox flush. ctx is cancelled when the session ends.
	OnConnected(ctx context.Context, w *proto.Welcome)
	// OnMessage is called from the read loop; it must not block for long.
	OnMessage(ctx context.Context, m *proto.Message)
	// OnBinary is called from the read loop with a tunnel data frame.
	OnBinary(ctx context.Context, frame []byte)
	// OnDisconnected is called once per session that reached welcome.
	OnDisconnected(err error)
}

// Config configures a Client.
type Config struct {
	URL      string
	DeviceID string
	Key      ed25519.PrivateKey
	Handler  Handler
	// Hello builds the hello payload sent right after welcome.
	Hello func() *proto.Hello
	// Uptime feeds heartbeat.uptimeSec.
	Uptime     func() float64
	Outbox     *Outbox // may be nil (no offline buffering)
	Logger     *slog.Logger
	HTTPClient *http.Client // default honours HTTPS_PROXY / HTTP_PROXY
	Backoff    Backoff
	UserAgent  string
}

// Client is a reconnecting gateway connection. Send/SendBinary are safe for
// concurrent use.
type Client struct {
	cfg          Config
	log          *slog.Logger
	mu           sync.RWMutex
	ws           *websocket.Conn
	heartbeatSec atomic.Int64
}

// New creates a Client; call Run to connect.
func New(cfg Config) *Client {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Transport: &http.Transport{
			Proxy:               http.ProxyFromEnvironment,
			TLSHandshakeTimeout: 15 * time.Second,
		}}
	}
	if cfg.Backoff == (Backoff{}) {
		cfg.Backoff = DefaultBackoff
	}
	if cfg.Uptime == nil {
		cfg.Uptime = func() float64 { return 0 }
	}
	c := &Client{cfg: cfg, log: cfg.Logger}
	c.heartbeatSec.Store(30)
	return c
}

// NormalizeURL turns a gateway base URL into the agent endpoint: http(s) is
// mapped to ws(s) and an empty path becomes /agent.
func NormalizeURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "ws", "wss":
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	default:
		return "", fmt.Errorf("unsupported gateway URL scheme %q", u.Scheme)
	}
	if u.Host == "" {
		return "", errors.New("gateway URL has no host")
	}
	if u.Path == "" || u.Path == "/" {
		u.Path = "/agent"
	}
	return u.String(), nil
}

// SetHeartbeat updates the heartbeat interval (seconds).
func (c *Client) SetHeartbeat(sec int) {
	if sec > 0 {
		c.heartbeatSec.Store(int64(sec))
	}
}

// Connected reports whether a welcomed session is active.
func (c *Client) Connected() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.ws != nil
}

// queueable lists frame types persisted to the outbox while offline.
func queueable(typ string) bool {
	switch typ {
	case proto.TypeTelemetry, proto.TypeEvent, proto.TypeCmdResult:
		return true
	}
	return false
}

// Send encodes and sends a payload. Telemetry, events and command results
// are queued in the outbox when offline (or if the write fails).
func (c *Client) Send(ctx context.Context, payload any) error {
	typ, ok := proto.TypeOf(payload)
	if !ok {
		return fmt.Errorf("send: unknown payload %T", payload)
	}
	frame, err := proto.Encode(payload)
	if err != nil {
		return err
	}
	return c.SendRaw(ctx, typ, frame)
}

// SendRaw sends an already encoded frame of the given type.
func (c *Client) SendRaw(ctx context.Context, typ string, frame []byte) error {
	c.mu.RLock()
	ws := c.ws
	c.mu.RUnlock()
	if ws != nil {
		wctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		err := ws.Write(wctx, websocket.MessageText, frame)
		cancel()
		if err == nil {
			return nil
		}
		c.log.Debug("write failed", "type", typ, "err", err)
	}
	if queueable(typ) && c.cfg.Outbox != nil {
		if err := c.cfg.Outbox.Push(frame); err != nil {
			return fmt.Errorf("outbox: %w", err)
		}
		return nil
	}
	return ErrOffline
}

// SendBinary sends a tunnel frame; it is never queued.
func (c *Client) SendBinary(ctx context.Context, frame []byte) error {
	c.mu.RLock()
	ws := c.ws
	c.mu.RUnlock()
	if ws == nil {
		return ErrOffline
	}
	wctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	return ws.Write(wctx, websocket.MessageBinary, frame)
}

// Run connects and reconnects until ctx is cancelled.
func (c *Client) Run(ctx context.Context) error {
	attempt := 0
	for {
		start := time.Now()
		welcomed, err := c.session(ctx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if welcomed && time.Since(start) > time.Minute {
			attempt = 0
		}
		delay := c.cfg.Backoff.Delay(attempt)
		attempt++
		c.log.Warn("gateway connection ended", "err", err, "closeCode", int(websocket.CloseStatus(err)),
			"retryIn", delay.Round(time.Millisecond).String(), "attempt", attempt)
		t := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			t.Stop()
			return ctx.Err()
		case <-t.C:
		}
	}
}

func (c *Client) session(ctx context.Context) (welcomed bool, err error) {
	dctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	hdr := http.Header{}
	if c.cfg.UserAgent != "" {
		hdr.Set("User-Agent", c.cfg.UserAgent)
	}
	ws, _, err := websocket.Dial(dctx, c.cfg.URL, &websocket.DialOptions{HTTPClient: c.cfg.HTTPClient, HTTPHeader: hdr})
	cancel()
	if err != nil {
		return false, fmt.Errorf("dial: %w", err)
	}
	defer ws.CloseNow()
	ws.SetReadLimit(proto.MaxFrameBytes)

	welcome, err := c.handshake(ctx, ws)
	if err != nil {
		return false, err
	}
	if welcome.Config.HeartbeatSec > 0 {
		c.SetHeartbeat(welcome.Config.HeartbeatSec)
	}
	c.log.Info("connected to gateway", "url", c.cfg.URL, "deviceId", c.cfg.DeviceID)

	sctx, scancel := context.WithCancel(ctx)
	defer scancel()

	// hello goes out before the session is published so it is the first frame.
	if c.cfg.Hello != nil {
		if err := writeJSON(sctx, ws, c.cfg.Hello()); err != nil {
			return false, fmt.Errorf("hello: %w", err)
		}
	}
	c.mu.Lock()
	c.ws = ws
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.ws = nil
		c.mu.Unlock()
		c.cfg.Handler.OnDisconnected(err)
	}()

	if c.cfg.Outbox != nil {
		n, err := c.cfg.Outbox.Drain(func(frame []byte) error {
			wctx, cancel := context.WithTimeout(sctx, 30*time.Second)
			defer cancel()
			return ws.Write(wctx, websocket.MessageText, frame)
		})
		if n > 0 {
			c.log.Info("flushed outbox", "frames", n)
		}
		if err != nil {
			return true, fmt.Errorf("outbox flush: %w", err)
		}
	}

	go c.cfg.Handler.OnConnected(sctx, welcome)
	go c.keepalive(sctx, ws)

	return true, c.readLoop(sctx, ws)
}

func (c *Client) handshake(ctx context.Context, ws *websocket.Conn) (*proto.Welcome, error) {
	hctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	m, err := readMessage(hctx, ws)
	if err != nil {
		return nil, fmt.Errorf("await challenge: %w", err)
	}
	ch, ok := m.Payload.(*proto.Challenge)
	if !ok {
		return nil, fmt.Errorf("expected challenge, got %s", m.Type)
	}
	sig := ed25519.Sign(c.cfg.Key, []byte(proto.AuthMessage(ch.Nonce, c.cfg.DeviceID)))
	auth := &proto.Auth{DeviceID: c.cfg.DeviceID, Signature: base64.StdEncoding.EncodeToString(sig)}
	if err := writeJSON(hctx, ws, auth); err != nil {
		return nil, fmt.Errorf("send auth: %w", err)
	}
	m, err = readMessage(hctx, ws)
	if err != nil {
		return nil, fmt.Errorf("await welcome: %w", err)
	}
	switch p := m.Payload.(type) {
	case *proto.Welcome:
		return p, nil
	case *proto.Error:
		return nil, fmt.Errorf("gateway rejected auth: %s: %s", p.Code, p.Message)
	}
	return nil, fmt.Errorf("expected welcome, got %s", m.Type)
}

func (c *Client) readLoop(ctx context.Context, ws *websocket.Conn) error {
	for {
		typ, data, err := ws.Read(ctx)
		if err != nil {
			return err
		}
		switch typ {
		case websocket.MessageBinary:
			c.cfg.Handler.OnBinary(ctx, data)
		case websocket.MessageText:
			m, err := proto.Decode(data)
			if err != nil {
				c.log.Warn("dropping invalid frame", "err", err)
				continue
			}
			if e, ok := m.Payload.(*proto.Error); ok {
				c.log.Warn("gateway error", "code", e.Code, "message", e.Message)
			}
			c.cfg.Handler.OnMessage(ctx, m)
		}
	}
}

// keepalive sends heartbeat frames and a WebSocket ping every heartbeat
// interval; a failed ping tears down the connection.
func (c *Client) keepalive(ctx context.Context, ws *websocket.Conn) {
	for {
		interval := time.Duration(c.heartbeatSec.Load()) * time.Second
		t := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
		if err := writeJSON(ctx, ws, &proto.Heartbeat{UptimeSec: c.cfg.Uptime()}); err != nil {
			c.log.Warn("heartbeat failed", "err", err)
			ws.CloseNow()
			return
		}
		pctx, cancel := context.WithTimeout(ctx, max(20*time.Second, interval))
		err := ws.Ping(pctx)
		cancel()
		if err != nil && ctx.Err() == nil {
			c.log.Warn("ping failed, reconnecting", "err", err)
			ws.CloseNow()
			return
		}
	}
}

func writeJSON(ctx context.Context, ws *websocket.Conn, payload any) error {
	frame, err := proto.Encode(payload)
	if err != nil {
		return err
	}
	wctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	return ws.Write(wctx, websocket.MessageText, frame)
}

func readMessage(ctx context.Context, ws *websocket.Conn) (*proto.Message, error) {
	for {
		typ, data, err := ws.Read(ctx)
		if err != nil {
			return nil, err
		}
		if typ != websocket.MessageText {
			continue
		}
		return proto.Decode(data)
	}
}
