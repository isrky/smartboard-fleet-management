package state

import (
	"crypto/ed25519"
	"encoding/base64"
	"fmt"
	"os"
	"testing"

	"github.com/smartboard-fleet/agent/internal/proto"
)

func TestIdempotencySetBoundedAndPersistent(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 600 {
		fresh, err := s.RememberCommand(fmt.Sprintf("cmd_%d", i))
		if err != nil || !fresh {
			t.Fatalf("remember %d: fresh=%v err=%v", i, fresh, err)
		}
	}
	if fresh, _ := s.RememberCommand("cmd_599"); fresh {
		t.Fatal("duplicate reported as fresh")
	}
	if s.SeenCommand("cmd_99") {
		t.Fatal("cmd_99 should have been evicted")
	}
	if !s.SeenCommand("cmd_100") {
		t.Fatal("cmd_100 should still be remembered")
	}

	s2, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(s2.st.RecentCommands) != MaxRecentCommands {
		t.Fatalf("persisted %d ids", len(s2.st.RecentCommands))
	}
	if !s2.SeenCommand("cmd_599") || s2.SeenCommand("cmd_0") {
		t.Fatal("reloaded idempotency set wrong")
	}
	fi, err := os.Stat(Path(dir))
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("state file mode %v", fi.Mode().Perm())
	}
}

func TestStateRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s, _ := Open(dir)
	_, priv, _ := ed25519.GenerateKey(nil)
	err := s.Update(func(st *State) {
		st.DeviceID = "dev_1"
		st.GatewayURL = "ws://x/agent"
		st.PrivateKey = base64.StdEncoding.EncodeToString(priv)
		st.SigningPublicKey = "enroll-key"
		st.Config = &proto.AgentConfig{HeartbeatSec: 30, TelemetrySec: 60, InventorySec: 3600, SigningPublicKey: "cfg-key"}
	})
	if err != nil {
		t.Fatal(err)
	}
	s2, _ := Open(dir)
	st := s2.Get()
	if !st.Enrolled() || st.EffectiveSigningKey() != "cfg-key" {
		t.Fatalf("bad state %+v", st)
	}
	k, err := st.Key()
	if err != nil || !k.Equal(priv) {
		t.Fatalf("key mismatch: %v", err)
	}
	// Mutating the copy must not affect the store.
	st.Config.HeartbeatSec = 1
	if s2.Get().Config.HeartbeatSec != 30 {
		t.Fatal("Get returned shared config")
	}
}
