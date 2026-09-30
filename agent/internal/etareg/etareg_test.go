package etareg

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

func fakeNet(t *testing.T, ifaces map[string]struct {
	mac      string
	wireless bool
}) {
	t.Helper()
	root := t.TempDir()
	for name, ifc := range ifaces {
		dir := filepath.Join(root, "class/net", name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if ifc.wireless {
			if err := os.Mkdir(filepath.Join(dir, "wireless"), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.WriteFile(filepath.Join(dir, "address"), []byte(ifc.mac+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	old := sysinfo.SysRoot
	sysinfo.SysRoot = root
	t.Cleanup(func() { sysinfo.SysRoot = old })
}

type iface = struct {
	mac      string
	wireless bool
}

func TestMACSkipsLoopbackAndWireless(t *testing.T) {
	fakeNet(t, map[string]iface{
		"lo":     {mac: "00:00:00:00:00:00"},
		"enp2s0": {mac: "aa:bb:cc:dd:ee:02"},
		"eno1":   {mac: "aa:bb:cc:dd:ee:01"},
		"a0":     {mac: "aa:bb:cc:dd:ee:03", wireless: true},
	})
	got, err := MAC()
	if err != nil {
		t.Fatal(err)
	}
	if got != "AA:BB:CC:DD:EE:01" {
		t.Fatalf("MAC() = %q, want first wired interface by name", got)
	}
}

func TestLookup(t *testing.T) {
	fakeNet(t, map[string]iface{"eno1": {mac: "aa:bb:cc:dd:ee:01"}})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("etap-app-code") != "eta_register!" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Query().Get("mac") != "AA:BB:CC:DD:EE:01" {
			_, _ = w.Write([]byte(`{"registered":false}`))
			return
		}
		_, _ = w.Write([]byte(`{"registered":true,"data":{"city_name":"Ankara","town_name":"Çankaya",
			"school_name":"Atatürk Anadolu Lisesi ","school_code":123456,"unit_name":" 9-A ","board_id":4821}}`))
	}))
	defer srv.Close()
	old := Endpoint
	Endpoint = srv.URL + "/api/board/check"
	t.Cleanup(func() { Endpoint = old })

	reg, err := Lookup(t.Context(), srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	if !reg.Registered || reg.SchoolCode != "123456" || reg.UnitName != "9-A" ||
		reg.SchoolName != "Atatürk Anadolu Lisesi" || reg.BoardID != "4821" || reg.MAC != "AA:BB:CC:DD:EE:01" {
		t.Fatalf("unexpected registration: %+v", reg)
	}

	fakeNet(t, map[string]iface{"eno1": {mac: "aa:bb:cc:dd:ee:99"}})
	reg, err = Lookup(t.Context(), srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	if reg.Registered || reg.SchoolCode != "" {
		t.Fatalf("expected unregistered, got %+v", reg)
	}

	AppCode = "wrong"
	t.Cleanup(func() { AppCode = "eta_register!" })
	if _, err := Lookup(t.Context(), srv.Client()); err == nil {
		t.Fatal("expected HTTP error on 401")
	}
}
