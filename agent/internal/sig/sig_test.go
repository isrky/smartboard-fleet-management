package sig

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"testing"
)

func TestVerify(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.StdEncoding.EncodeToString(pub)
	body := []byte("#!/bin/bash\necho merhaba\n")
	digest, signature := Sign(priv, body)

	if err := Verify(pubB64, body, digest, signature); err != nil {
		t.Fatalf("valid signature rejected: %v", err)
	}
	if err := Verify(pubB64, []byte("tampered"), digest, signature); !errors.Is(err, ErrDigest) {
		t.Fatalf("tampered body: got %v", err)
	}

	otherPub, otherPriv, _ := ed25519.GenerateKey(nil)
	_, otherSig := Sign(otherPriv, body)
	if err := Verify(pubB64, body, digest, otherSig); !errors.Is(err, ErrSignature) {
		t.Fatalf("foreign signature: got %v", err)
	}
	if err := Verify(base64.StdEncoding.EncodeToString(otherPub), body, digest, signature); !errors.Is(err, ErrSignature) {
		t.Fatalf("wrong key: got %v", err)
	}
	// Signature must be over the hex string, not the raw digest bytes.
	if err := VerifyDigest(pubB64, digest, base64.StdEncoding.EncodeToString(ed25519.Sign(priv, body))); !errors.Is(err, ErrSignature) {
		t.Fatalf("signature over body accepted: %v", err)
	}
	if err := Verify("", body, digest, signature); !errors.Is(err, ErrNoKey) {
		t.Fatalf("empty key: got %v", err)
	}
	if err := Verify(pubB64, body, digest, "!!!"); !errors.Is(err, ErrSignature) {
		t.Fatalf("garbage signature: got %v", err)
	}
}
