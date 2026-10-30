// Package state persists the agent identity and runtime state in
// /var/lib/etap-agent/state.json (mode 0600).
package state

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/smartboard-fleet/agent/internal/proto"
)

// DefaultDir is where the packaged agent keeps its state.
const DefaultDir = "/var/lib/etap-agent"

// MaxRecentCommands bounds the idempotency set.
const MaxRecentCommands = 500

// State is the on-disk document.
type State struct {
	DeviceID   string `json:"deviceId"`
	GatewayURL string `json:"gatewayUrl"`
	// PrivateKey is the base64 Ed25519 private key (64-byte seed+public form).
	PrivateKey       string `json:"privateKey"`
	SigningPublicKey string `json:"signingPublicKey"`
	// RecentCommands holds the last MaxRecentCommands command ids, oldest first.
	RecentCommands []string           `json:"recentCommands"`
	Config         *proto.AgentConfig `json:"config"`
	// TouchLocked is the desired touch state, kept so a reboot or a fresh login does not
	// silently hand the panel back to whoever walks up to it.
	TouchLocked bool `json:"touchLocked"`
	// LastBootTime (epoch ms) is used to emit the boot event once per boot.
	LastBootTime int64 `json:"lastBootTime"`
}

// Enrolled reports whether the identity fields are present.
func (s State) Enrolled() bool {
	return s.DeviceID != "" && s.GatewayURL != "" && s.PrivateKey != ""
}

// Key decodes the private key.
func (s State) Key() (ed25519.PrivateKey, error) {
	b, err := base64.StdEncoding.DecodeString(s.PrivateKey)
	if err != nil {
		return nil, fmt.Errorf("state: private key: %w", err)
	}
	switch len(b) {
	case ed25519.PrivateKeySize:
		return ed25519.PrivateKey(b), nil
	case ed25519.SeedSize:
		return ed25519.NewKeyFromSeed(b), nil
	}
	return nil, fmt.Errorf("state: private key has %d bytes", len(b))
}

// EffectiveSigningKey prefers the key pushed via config over the enrollment one.
func (s State) EffectiveSigningKey() string {
	if s.Config != nil && s.Config.SigningPublicKey != "" {
		return s.Config.SigningPublicKey
	}
	return s.SigningPublicKey
}

// Store guards a State and persists every mutation atomically.
type Store struct {
	path string
	mu   sync.Mutex
	st   State
	seen map[string]struct{}
}

// Path returns the state file path inside dir.
func Path(dir string) string { return filepath.Join(dir, "state.json") }

// Open loads dir/state.json, creating dir (0700) if needed. A missing file
// yields an empty state.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: Path(dir), seen: map[string]struct{}{}}
	b, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(b, &s.st); err != nil {
			return nil, fmt.Errorf("state: parse %s: %w", s.path, err)
		}
	}
	for _, id := range s.st.RecentCommands {
		s.seen[id] = struct{}{}
	}
	return s, nil
}

// Get returns a copy of the current state.
func (s *Store) Get() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := s.st
	c.RecentCommands = nil // not needed by readers; avoid copying 500 ids
	if s.st.Config != nil {
		cfg := *s.st.Config
		c.Config = &cfg
	}
	return c
}

// Update mutates the state and saves it.
func (s *Store) Update(fn func(*State)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	fn(&s.st)
	return s.saveLocked()
}

// SeenCommand reports whether id was already recorded.
func (s *Store) SeenCommand(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.seen[id]
	return ok
}

// RememberCommand records id (evicting the oldest beyond the bound) and
// persists. It returns false if the id was already known.
func (s *Store) RememberCommand(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.seen[id]; ok {
		return false, nil
	}
	s.seen[id] = struct{}{}
	s.st.RecentCommands = append(s.st.RecentCommands, id)
	if over := len(s.st.RecentCommands) - MaxRecentCommands; over > 0 {
		for _, old := range s.st.RecentCommands[:over] {
			delete(s.seen, old)
		}
		s.st.RecentCommands = append([]string(nil), s.st.RecentCommands[over:]...)
	}
	return true, s.saveLocked()
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(&s.st, "", "  ")
	if err != nil {
		return err
	}
	return WriteFileAtomic(s.path, b, 0o600)
}

// WriteFileAtomic writes data to a temp file in the same directory, fsyncs
// and renames it over path.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".tmp*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name) // no-op after successful rename
	if err := tmp.Chmod(perm); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}
