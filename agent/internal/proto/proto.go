// Package proto mirrors the agent <-> gateway wire protocol v1 defined in
// src/lib/protocol/index.ts (zod, source of truth) and protocol/PROTOCOL.md.
//
// Every message is a JSON envelope {v, type, id, ts, payload}. Payload shapes
// live in payloads.go, command argument shapes (with validation) in args.go
// and the binary tunnel frame format in tunnel.go.
package proto

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// Version is the protocol version carried in every envelope.
const Version = 1

// MaxFrameBytes is the maximum size of a single WebSocket frame.
const MaxFrameBytes = 16 << 20

// Message type names.
const (
	TypeChallenge    = "challenge"
	TypeWelcome      = "welcome"
	TypeCmd          = "cmd"
	TypeCmdCancel    = "cmd.cancel"
	TypeConfigUpdate = "config.update"
	TypeTunnelOpen   = "tunnel.open"
	TypeTunnelClose  = "tunnel.close"
	TypeError        = "error"

	TypeAuth        = "auth"
	TypeHello       = "hello"
	TypeHeartbeat   = "heartbeat"
	TypeTelemetry   = "telemetry"
	TypeInventory   = "inventory"
	TypeCmdAck      = "cmd.ack"
	TypeCmdProgress = "cmd.progress"
	TypeCmdResult   = "cmd.result"
	TypeEvent       = "event"
	TypeTunnelReady = "tunnel.ready"
)

// AuthMessage is the ASCII string the agent signs during the handshake.
func AuthMessage(nonce, deviceID string) string {
	return "etap-agent-auth:v1:" + nonce + ":" + deviceID
}

// Envelope is the outer JSON object of every text frame.
type Envelope struct {
	V       int             `json:"v"`
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	TS      int64           `json:"ts"`
	Payload json.RawMessage `json:"payload"`
}

// Message is a decoded envelope whose Payload is a pointer to the concrete
// payload struct for Type (e.g. *Welcome for "welcome").
type Message struct {
	V       int
	Type    string
	ID      string
	TS      int64
	Payload any
}

// ErrProtocol wraps every decoding / validation failure.
var ErrProtocol = errors.New("protocol error")

func protoErr(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrProtocol, fmt.Sprintf(format, a...))
}

// newPayload returns a pointer to a fresh payload struct for a message type.
func newPayload(typ string) (any, bool) {
	switch typ {
	case TypeChallenge:
		return &Challenge{}, true
	case TypeWelcome:
		return &Welcome{}, true
	case TypeCmd:
		return &Cmd{}, true
	case TypeCmdCancel:
		return &CmdCancel{}, true
	case TypeConfigUpdate:
		return &ConfigUpdate{}, true
	case TypeTunnelOpen:
		return &TunnelOpen{}, true
	case TypeTunnelClose:
		return &TunnelClose{}, true
	case TypeError:
		return &Error{}, true
	case TypeAuth:
		return &Auth{}, true
	case TypeHello:
		return &Hello{}, true
	case TypeHeartbeat:
		return &Heartbeat{}, true
	case TypeTelemetry:
		return &Telemetry{}, true
	case TypeInventory:
		return &Inventory{}, true
	case TypeCmdAck:
		return &CmdAck{}, true
	case TypeCmdProgress:
		return &CmdProgress{}, true
	case TypeCmdResult:
		return &CmdResult{}, true
	case TypeEvent:
		return &Event{}, true
	case TypeTunnelReady:
		return &TunnelReady{}, true
	}
	return nil, false
}

// Types lists every known message type.
var Types = []string{
	TypeChallenge, TypeWelcome, TypeCmd, TypeCmdCancel, TypeConfigUpdate, TypeTunnelOpen,
	TypeTunnelClose, TypeError, TypeAuth, TypeHello, TypeHeartbeat, TypeTelemetry,
	TypeInventory, TypeCmdAck, TypeCmdProgress, TypeCmdResult, TypeEvent, TypeTunnelReady,
}

// TypeOf returns the message type name for a payload value (pointer or not).
func TypeOf(p any) (string, bool) {
	switch p.(type) {
	case Challenge, *Challenge:
		return TypeChallenge, true
	case Welcome, *Welcome:
		return TypeWelcome, true
	case Cmd, *Cmd:
		return TypeCmd, true
	case CmdCancel, *CmdCancel:
		return TypeCmdCancel, true
	case ConfigUpdate, *ConfigUpdate:
		return TypeConfigUpdate, true
	case TunnelOpen, *TunnelOpen:
		return TypeTunnelOpen, true
	case TunnelClose, *TunnelClose:
		return TypeTunnelClose, true
	case Error, *Error:
		return TypeError, true
	case Auth, *Auth:
		return TypeAuth, true
	case Hello, *Hello:
		return TypeHello, true
	case Heartbeat, *Heartbeat:
		return TypeHeartbeat, true
	case Telemetry, *Telemetry:
		return TypeTelemetry, true
	case Inventory, *Inventory:
		return TypeInventory, true
	case CmdAck, *CmdAck:
		return TypeCmdAck, true
	case CmdProgress, *CmdProgress:
		return TypeCmdProgress, true
	case CmdResult, *CmdResult:
		return TypeCmdResult, true
	case Event, *Event:
		return TypeEvent, true
	case TunnelReady, *TunnelReady:
		return TypeTunnelReady, true
	}
	return "", false
}

func unmarshal(data []byte, v any, strict bool) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	if strict {
		dec.DisallowUnknownFields()
	}
	if err := dec.Decode(v); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("trailing data")
	}
	return nil
}

// Decode parses one text frame. Unknown JSON fields are ignored (the gateway
// may add fields in a compatible way), but required fields and value
// constraints are validated.
func Decode(raw []byte) (*Message, error) { return decode(raw, false) }

// DecodeStrict is like Decode but rejects unknown fields anywhere in the
// envelope or payload. Used by tests to keep the Go mirror exact.
func DecodeStrict(raw []byte) (*Message, error) { return decode(raw, true) }

func decode(raw []byte, strict bool) (*Message, error) {
	var env struct {
		V       *int            `json:"v"`
		Type    string          `json:"type"`
		ID      *string         `json:"id"`
		TS      *float64        `json:"ts"`
		Payload json.RawMessage `json:"payload"`
	}
	if err := unmarshal(raw, &env, strict); err != nil {
		return nil, protoErr("invalid envelope: %v", err)
	}
	if env.V == nil || *env.V != Version {
		return nil, protoErr("unsupported protocol version")
	}
	if env.ID == nil || env.TS == nil {
		return nil, protoErr("envelope missing id or ts")
	}
	p, ok := newPayload(env.Type)
	if !ok {
		return nil, protoErr("unknown message type: %q", env.Type)
	}
	if len(env.Payload) == 0 || string(env.Payload) == "null" {
		return nil, protoErr("%s: missing payload", env.Type)
	}
	if err := checkRequired(env.Payload, p); err != nil {
		return nil, protoErr("invalid %s payload: %v", env.Type, err)
	}
	if err := unmarshal(env.Payload, p, strict); err != nil {
		return nil, protoErr("invalid %s payload: %v", env.Type, err)
	}
	if v, ok := p.(validator); ok {
		if err := v.validate(); err != nil {
			return nil, protoErr("invalid %s payload: %v", env.Type, err)
		}
	}
	return &Message{V: *env.V, Type: env.Type, ID: *env.ID, TS: int64(*env.TS), Payload: p}, nil
}

type validator interface{ validate() error }

// normalizer replaces nil slices with empty ones so arrays encode as [] not null.
type normalizer interface{ normalize() }

// NewID returns a random RFC 4122 v4 UUID string.
func NewID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return bytesToUUID(b[:])
}

// Encode wraps a payload in a fresh envelope (new id, ts = now) and marshals it.
func Encode(payload any) ([]byte, error) {
	return EncodeWith(NewID(), time.Now().UnixMilli(), payload)
}

// EncodeWith marshals a payload with an explicit envelope id and timestamp.
func EncodeWith(id string, ts int64, payload any) ([]byte, error) {
	typ, ok := TypeOf(payload)
	if !ok {
		return nil, fmt.Errorf("proto: unknown payload type %T", payload)
	}
	if n, ok := payload.(normalizer); ok {
		n.normalize()
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("proto: marshal %s: %w", typ, err)
	}
	return json.Marshal(Envelope{V: Version, Type: typ, ID: id, TS: ts, Payload: body})
}
