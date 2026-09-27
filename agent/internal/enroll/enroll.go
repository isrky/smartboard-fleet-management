// Package enroll performs the one-time HTTP enrollment (POST /api/enroll).
package enroll

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/state"
)

// Device holds what the board reports about itself during enrollment.
type Device struct {
	Hostname     string
	Serial       string
	MACs         []string
	AgentVersion string
}

// Result of a successful enrollment.
type Result struct {
	Response proto.EnrollResponse
	Key      ed25519.PrivateKey
}

// EndpointURL returns <server>/api/enroll.
func EndpointURL(server string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(server))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("invalid server URL %q (expected http(s)://host)", server)
	}
	u.Path = strings.TrimSuffix(u.Path, "/") + "/api/enroll"
	return u.String(), nil
}

// Enroll generates a fresh Ed25519 key and registers it with the server.
func Enroll(ctx context.Context, hc *http.Client, server, token string, d Device) (*Result, error) {
	if token == "" {
		return nil, errors.New("enrollment token is required")
	}
	endpoint, err := EndpointURL(server)
	if err != nil {
		return nil, err
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		return nil, err
	}
	macs := d.MACs
	if macs == nil {
		macs = []string{}
	}
	body, _ := json.Marshal(proto.EnrollRequest{
		Token: token, PublicKey: base64.StdEncoding.EncodeToString(pub),
		Hostname: d.Hostname, Serial: d.Serial, MACs: macs, AgentVersion: d.AgentVersion,
	})
	if hc == nil {
		hc = &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{Proxy: http.ProxyFromEnvironment}}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := hc.Do(req)
	if err != nil {
		return nil, fmt.Errorf("enroll: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("enroll: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var er proto.EnrollResponse
	if err := json.Unmarshal(raw, &er); err != nil {
		return nil, fmt.Errorf("enroll: bad response: %w", err)
	}
	if er.DeviceID == "" || er.GatewayURL == "" {
		return nil, errors.New("enroll: response lacks deviceId or gatewayUrl")
	}
	return &Result{Response: er, Key: priv}, nil
}

// Save stores an enrollment result in the state store.
func Save(store *state.Store, r *Result) error {
	return store.Update(func(st *state.State) {
		st.DeviceID = r.Response.DeviceID
		st.GatewayURL = r.Response.GatewayURL
		st.SigningPublicKey = r.Response.SigningPublicKey
		st.PrivateKey = base64.StdEncoding.EncodeToString(r.Key)
		st.Config = nil // the gateway pushes config in welcome
	})
}
