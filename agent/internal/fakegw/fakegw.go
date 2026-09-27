// Package fakegw is an in-process stand-in for the web app enrollment
// endpoint (POST /api/enroll) and the gateway (/agent) used by tests. It
// validates every frame the agent sends with proto.DecodeStrict.
package fakegw

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/smartboard-fleet/agent/internal/proto"
)

// Token is the only enrollment token accepted.
const Token = "good-token"

// Frame is a message received from a device.
type Frame struct {
	DeviceID string
	Msg      *proto.Message
}

// Server is the fake web app + gateway.
type Server struct {
	t       testing.TB
	URL     string
	Config  proto.AgentConfig
	srv     *httptest.Server
	mu      sync.Mutex
	devices map[string]ed25519.PublicKey
	conns   map[string]chan any
	In      chan Frame
}

// New starts a server; it is closed via t.Cleanup.
func New(t testing.TB) *Server {
	s := &Server{
		t: t, devices: map[string]ed25519.PublicKey{}, conns: map[string]chan any{}, In: make(chan Frame, 4096),
		Config: proto.AgentConfig{HeartbeatSec: 1, TelemetrySec: 1, InventorySec: 86400},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/enroll", s.enroll)
	mux.HandleFunc("/agent", s.agent)
	s.srv = httptest.NewServer(mux)
	s.URL = s.srv.URL
	t.Cleanup(s.srv.Close)
	return s
}

func (s *Server) enroll(w http.ResponseWriter, r *http.Request) {
	var req proto.EnrollRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil || req.Token != Token {
		http.Error(w, "bad token", http.StatusUnauthorized)
		return
	}
	pub, err := base64.StdEncoding.DecodeString(req.PublicKey)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		http.Error(w, "bad key", http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	id := fmt.Sprintf("dev_%02d", len(s.devices)+1)
	s.devices[id] = pub
	s.mu.Unlock()
	_ = json.NewEncoder(w).Encode(proto.EnrollResponse{
		DeviceID: id, GatewayURL: strings.Replace(s.URL, "http://", "ws://", 1) + "/agent", SigningPublicKey: "",
	})
}

// Send queues a gateway -> agent payload for a connected device.
func (s *Server) Send(deviceID string, p any) {
	s.mu.Lock()
	ch := s.conns[deviceID]
	s.mu.Unlock()
	if ch == nil {
		s.t.Errorf("fakegw: device %s not connected", deviceID)
		return
	}
	ch <- p
}

// Connected reports whether a device currently has a session.
func (s *Server) Connected(deviceID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conns[deviceID] != nil
}

func (s *Server) agent(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(proto.MaxFrameBytes)
	ctx := r.Context()
	send := func(p any) {
		b, _ := proto.Encode(p)
		_ = ws.Write(ctx, websocket.MessageText, b)
	}
	nonce := make([]byte, 32)
	_, _ = rand.Read(nonce)
	n := base64.StdEncoding.EncodeToString(nonce)
	send(&proto.Challenge{Nonce: n})
	_, data, err := ws.Read(ctx)
	if err != nil {
		return
	}
	m, err := proto.DecodeStrict(data)
	if err != nil {
		s.t.Errorf("fakegw: bad auth: %v", err)
		return
	}
	auth := m.Payload.(*proto.Auth)
	sig, _ := base64.StdEncoding.DecodeString(auth.Signature)
	s.mu.Lock()
	pub := s.devices[auth.DeviceID]
	s.mu.Unlock()
	if pub == nil || !ed25519.Verify(pub, []byte(proto.AuthMessage(n, auth.DeviceID)), sig) {
		send(&proto.Error{Code: "auth_failed", Message: "signature mismatch"})
		ws.Close(4001, "auth failed")
		return
	}
	send(&proto.Welcome{ServerTime: time.Now().UnixMilli(), Config: s.Config})

	out := make(chan any, 64)
	s.mu.Lock()
	s.conns[auth.DeviceID] = out
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.conns[auth.DeviceID] == out {
			delete(s.conns, auth.DeviceID)
		}
		s.mu.Unlock()
	}()
	go func() {
		for {
			select {
			case p := <-out:
				send(p)
			case <-ctx.Done():
				return
			}
		}
	}()
	for {
		typ, data, err := ws.Read(ctx)
		if err != nil {
			return
		}
		if typ != websocket.MessageText {
			continue
		}
		m, err := proto.DecodeStrict(data)
		if err != nil {
			s.t.Errorf("fakegw: device sent invalid frame: %v\n%s", err, data)
			continue
		}
		select {
		case s.In <- Frame{DeviceID: auth.DeviceID, Msg: m}:
		default: // drop if the test is not consuming
		}
	}
}

// Next waits for the next frame of type typ matching fn (other frames are skipped).
func (s *Server) Next(t testing.TB, typ string, fn func(Frame) bool) Frame {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for {
		select {
		case f := <-s.In:
			if f.Msg.Type == typ && (fn == nil || fn(f)) {
				return f
			}
		case <-ctx.Done():
			t.Fatalf("fakegw: timeout waiting for %s", typ)
		}
	}
}

// ForCmd matches cmd.ack / cmd.result / cmd.progress frames of a command.
func ForCmd(id string) func(Frame) bool {
	return func(f Frame) bool {
		switch p := f.Msg.Payload.(type) {
		case *proto.CmdAck:
			return p.CommandID == id
		case *proto.CmdResult:
			return p.CommandID == id
		case *proto.CmdProgress:
			return p.CommandID == id
		}
		return false
	}
}

// EventKind matches event frames of a kind.
func EventKind(kind string) func(Frame) bool {
	return func(f Frame) bool { return f.Msg.Payload.(*proto.Event).Kind == kind }
}

// Cmd builds a cmd payload.
func Cmd(id, kind, args string, deadline time.Time) *proto.Cmd {
	return &proto.Cmd{CommandID: id, Kind: kind, Args: json.RawMessage(args), Deadline: deadline.UnixMilli()}
}
