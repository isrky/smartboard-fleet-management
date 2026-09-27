// Package sig verifies server-signed payloads (run_script bodies and
// agent_update downloads): sha256(payload) must equal the given hex digest and
// the Ed25519 signature must be valid over the ASCII hex digest.
package sig

import (
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

var (
	ErrNoKey     = errors.New("no signing public key configured")
	ErrDigest    = errors.New("sha256 mismatch")
	ErrSignature = errors.New("signature verification failed")
)

// PublicKey decodes a base64 raw 32-byte Ed25519 key.
func PublicKey(b64 string) (ed25519.PublicKey, error) {
	if strings.TrimSpace(b64) == "" {
		return nil, ErrNoKey
	}
	b, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return nil, fmt.Errorf("signing key: %w", err)
	}
	if len(b) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("signing key has %d bytes", len(b))
	}
	return ed25519.PublicKey(b), nil
}

// VerifyDigest checks the Ed25519 signature (base64) over the lowercase hex
// digest string.
func VerifyDigest(pubB64, hexDigest, sigB64 string) error {
	pub, err := PublicKey(pubB64)
	if err != nil {
		return err
	}
	s, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil || len(s) != ed25519.SignatureSize {
		return ErrSignature
	}
	if !ed25519.Verify(pub, []byte(hexDigest), s) {
		return ErrSignature
	}
	return nil
}

// Verify checks both sha256(body) == hexDigest and the signature.
func Verify(pubB64 string, body []byte, hexDigest, sigB64 string) error {
	sum := sha256.Sum256(body)
	return VerifySum(pubB64, sum[:], hexDigest, sigB64)
}

// VerifySum is Verify for an already computed sha256 sum.
func VerifySum(pubB64 string, sum []byte, hexDigest, sigB64 string) error {
	got := hex.EncodeToString(sum)
	if subtle.ConstantTimeCompare([]byte(got), []byte(hexDigest)) != 1 {
		return ErrDigest
	}
	return VerifyDigest(pubB64, hexDigest, sigB64)
}

// Sign is the counterpart used by tests and the fake fleet: it returns the hex
// digest of body and a base64 signature over it.
func Sign(priv ed25519.PrivateKey, body []byte) (hexDigest, sigB64 string) {
	sum := sha256.Sum256(body)
	hexDigest = hex.EncodeToString(sum[:])
	return hexDigest, base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(hexDigest)))
}
