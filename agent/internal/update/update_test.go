package update

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/sig"
)

func TestInstall(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	pubB64 := base64.StdEncoding.EncodeToString(pub)
	good := append([]byte("\x7fELF"), []byte("fake binary v2")...)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/good":
			_, _ = w.Write(good)
		case "/text":
			_, _ = w.Write([]byte("not elf"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	target := filepath.Join(dir, "etap-agent")
	_ = os.WriteFile(target, []byte("\x7fELF old"), 0o755)
	u := &Updater{Target: target, HTTPClient: srv.Client()}

	digest, signature := sig.Sign(priv, good)
	// Wrong signature -> refused, old binary untouched.
	_, badSig := sig.Sign(priv, []byte("other"))
	err := u.Install(t.Context(), &proto.AgentUpdateArgs{Version: "2", URL: srv.URL + "/good", SHA256: digest, Signature: badSig}, pubB64)
	if !errors.Is(err, sig.ErrSignature) {
		t.Fatalf("bad signature: %v", err)
	}
	if b, _ := os.ReadFile(target); string(b) != "\x7fELF old" {
		t.Fatal("target replaced despite bad signature")
	}
	// Digest mismatch.
	tdigest, tsig := sig.Sign(priv, []byte("not elf"))
	err = u.Install(t.Context(), &proto.AgentUpdateArgs{URL: srv.URL + "/good", SHA256: tdigest, Signature: tsig}, pubB64)
	if !errors.Is(err, sig.ErrDigest) {
		t.Fatalf("digest mismatch: %v", err)
	}
	// Correctly signed but not an ELF.
	err = u.Install(t.Context(), &proto.AgentUpdateArgs{URL: srv.URL + "/text", SHA256: tdigest, Signature: tsig}, pubB64)
	if err == nil {
		t.Fatal("non-ELF accepted")
	}
	// 404.
	if err := u.Install(t.Context(), &proto.AgentUpdateArgs{URL: srv.URL + "/missing", SHA256: digest, Signature: signature}, pubB64); err == nil {
		t.Fatal("404 accepted")
	}
	// Success.
	if err := u.Install(t.Context(), &proto.AgentUpdateArgs{URL: srv.URL + "/good", SHA256: digest, Signature: signature}, pubB64); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(target)
	fi, _ := os.Stat(target)
	if string(b) != string(good) || fi.Mode().Perm() != 0o755 {
		t.Fatalf("target not replaced correctly: %q %v", b, fi.Mode())
	}
	left, _ := filepath.Glob(filepath.Join(dir, ".etap-agent.new*"))
	if len(left) != 0 {
		t.Fatalf("temp files left: %v", left)
	}
}
