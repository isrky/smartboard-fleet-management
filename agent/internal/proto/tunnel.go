package proto

import (
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
)

// TunnelData is the kind byte of a tunnel data binary frame.
const TunnelData = 0x01

// TunnelHeaderLen is the size of the [kind][uuid] prefix.
const TunnelHeaderLen = 17

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// IsUUID reports whether s is a canonical hyphenated UUID string.
func IsUUID(s string) bool { return uuidRe.MatchString(s) }

// UUIDToBytes converts a hyphenated UUID into its 16 bytes in string order
// (big-endian), matching uuidToBytes in the TS source.
func UUIDToBytes(s string) ([16]byte, error) {
	var out [16]byte
	if !IsUUID(s) {
		return out, errors.New("proto: invalid uuid")
	}
	_, err := hex.Decode(out[:], []byte(strings.ReplaceAll(s, "-", "")))
	return out, err
}

func bytesToUUID(b []byte) string {
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

// EncodeTunnelFrame builds [0x01][16-byte session uuid][data].
func EncodeTunnelFrame(sessionID string, data []byte) ([]byte, error) {
	id, err := UUIDToBytes(sessionID)
	if err != nil {
		return nil, err
	}
	out := make([]byte, TunnelHeaderLen+len(data))
	out[0] = TunnelData
	copy(out[1:TunnelHeaderLen], id[:])
	copy(out[TunnelHeaderLen:], data)
	return out, nil
}

// DecodeTunnelFrame splits a binary frame; the returned data aliases frame.
// Session ids are returned lowercase.
func DecodeTunnelFrame(frame []byte) (sessionID string, data []byte, err error) {
	if len(frame) < TunnelHeaderLen || frame[0] != TunnelData {
		return "", nil, errors.New("proto: bad tunnel frame")
	}
	return bytesToUUID(frame[1:TunnelHeaderLen]), frame[TunnelHeaderLen:], nil
}

// Browser -> agent payload types inside a pty tunnel. Agent -> browser is raw
// PTY output.
const (
	PTYInput  = 0x00 // [0x00][keystroke bytes]
	PTYResize = 0x01 // [0x01][cols u16 BE][rows u16 BE]
)

// DecodePTYResize parses a PTYResize payload.
func DecodePTYResize(b []byte) (cols, rows int, err error) {
	if len(b) != 5 || b[0] != PTYResize {
		return 0, 0, errors.New("proto: bad pty resize")
	}
	cols = int(b[1])<<8 | int(b[2])
	rows = int(b[3])<<8 | int(b[4])
	if cols < 1 || rows < 1 || cols > MaxPTYSize || rows > MaxPTYSize {
		return 0, 0, errors.New("proto: pty size out of range")
	}
	return cols, rows, nil
}
