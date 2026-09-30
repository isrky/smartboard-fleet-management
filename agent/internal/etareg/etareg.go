// Package etareg looks up the board's ETA Kayıt registration (school and
// classroom) in MEB's ETAP registry. ETA Kayıt (the eta-register package)
// keeps nothing on disk: the registry is keyed by the board's wired MAC and
// read back with the same unauthenticated endpoint the app itself uses.
package etareg

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

// Endpoint, AppCode and AppDir mirror eta-register 2.0.8 (src/config.py) and
// can be overridden in tests.
var (
	Endpoint = "http://api-etap.eba.gov.tr:1000/api/board/check"
	AppCode  = "eta_register!"
	AppDir   = "/usr/share/pardus/eta-register"
)

// Installed reports whether ETA Kayıt is on this board; boards without it are
// not in the registry, so there is nothing to look up.
func Installed() bool {
	_, err := os.Stat(AppDir)
	return err == nil
}

// MAC returns the registry key: the first non-loopback, non-wireless
// interface in /sys/class/net (by name), upper-cased, as etainfo picks it.
func MAC() (string, error) {
	dir := sysinfo.SysRoot + "/class/net"
	ents, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	names := make([]string, 0, len(ents))
	for _, e := range ents {
		names = append(names, e.Name())
	}
	sort.Strings(names)
	for _, n := range names {
		if n == "lo" {
			continue
		}
		if _, err := os.Stat(dir + "/" + n + "/wireless"); err == nil {
			continue
		}
		mac := sysinfo.ReadTrim(dir + "/" + n + "/address")
		if mac == "" || mac == "00:00:00:00:00:00" {
			continue
		}
		return strings.ToUpper(mac), nil
	}
	return "", fmt.Errorf("no wired interface in %s", dir)
}

type checkResponse struct {
	Registered bool `json:"registered"`
	Data       *struct {
		CityName   string `json:"city_name"`
		TownName   string `json:"town_name"`
		SchoolName string `json:"school_name"`
		SchoolCode any    `json:"school_code"` // number in practice; string tolerated
		UnitName   string `json:"unit_name"`
		BoardID    any    `json:"board_id"`
	} `json:"data"`
}

// Lookup asks the registry about this board. A nil client uses a 10 s timeout.
func Lookup(ctx context.Context, client *http.Client) (*proto.EtaRegistration, error) {
	mac, err := MAC()
	if err != nil {
		return nil, err
	}
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, Endpoint+"?mac="+url.QueryEscape(mac), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("etap-app-code", AppCode)
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("eta registry: HTTP %d", res.StatusCode)
	}
	var body checkResponse
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return nil, fmt.Errorf("eta registry: %w", err)
	}
	reg := &proto.EtaRegistration{Registered: body.Registered, MAC: mac, CheckedAt: time.Now().UnixMilli()}
	if body.Registered && body.Data != nil {
		d := body.Data
		reg.SchoolCode = str(d.SchoolCode)
		reg.SchoolName = strings.TrimSpace(d.SchoolName)
		reg.CityName = strings.TrimSpace(d.CityName)
		reg.TownName = strings.TrimSpace(d.TownName)
		reg.UnitName = strings.TrimSpace(d.UnitName)
		reg.BoardID = str(d.BoardID)
	}
	return reg, nil
}

func str(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(x)
	case float64:
		return fmt.Sprintf("%.0f", x)
	default:
		return fmt.Sprint(x)
	}
}
