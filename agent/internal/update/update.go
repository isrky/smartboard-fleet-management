// Package update implements agent self-update: download, verify sha256 and
// the Ed25519 signature over the hex digest, then atomically replace the
// binary. Restarting the service is left to the caller (after it has sent
// the cmd.result).
package update

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/sig"
)

// DefaultTarget is where the package installs the agent.
const DefaultTarget = "/usr/bin/etap-agent"

// MaxDownload bounds the download size.
const MaxDownload = 200 << 20

// Updater downloads and installs a new agent binary.
type Updater struct {
	Target     string
	HTTPClient *http.Client
}

// New returns an updater for DefaultTarget honouring proxy env vars.
func New() *Updater {
	return &Updater{
		Target: DefaultTarget,
		HTTPClient: &http.Client{
			Timeout:   10 * time.Minute,
			Transport: &http.Transport{Proxy: http.ProxyFromEnvironment},
		},
	}
}

// Install downloads args.URL next to the target, verifies it with pubKey
// (base64) and renames it over the target. The old binary keeps running.
func (u *Updater) Install(ctx context.Context, args *proto.AgentUpdateArgs, pubKey string) error {
	if _, err := sig.PublicKey(pubKey); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, args.URL, nil)
	if err != nil {
		return err
	}
	resp, err := u.HTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("download: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download: HTTP %d", resp.StatusCode)
	}

	dir := filepath.Dir(u.Target)
	tmp, err := os.CreateTemp(dir, ".etap-agent.new*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName) // no-op once renamed

	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(resp.Body, MaxDownload+1))
	if err == nil && n > MaxDownload {
		err = errors.New("download too large")
	}
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("download: %w", err)
	}
	if err := sig.VerifySum(pubKey, h.Sum(nil), args.SHA256, args.Signature); err != nil {
		return err
	}
	if err := checkELF(tmpName); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, 0o755); err != nil {
		return err
	}
	return os.Rename(tmpName, u.Target)
}

func checkELF(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	var magic [4]byte
	if _, err := io.ReadFull(f, magic[:]); err != nil || !bytes.Equal(magic[:], []byte("\x7fELF")) {
		return errors.New("downloaded file is not an ELF binary")
	}
	return nil
}

// Restart asks systemd to restart the service without waiting for it.
func Restart(ctx context.Context) error {
	return exec.CommandContext(ctx, "systemctl", "--no-block", "restart", "etap-agent.service").Run()
}
