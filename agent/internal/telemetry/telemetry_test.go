package telemetry

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCPUPercent(t *testing.T) {
	a, err := ParseCPUTimes("cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 2 3 4\n")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := ParseCPUTimes("cpu  150 0 150 800 100 0 0 0 0 0\n")
	// delta total 200, delta idle 100 -> 50 %
	if got := CPUPercent(a, b); got != 50 {
		t.Fatalf("got %v", got)
	}
	if got := CPUPercent(b, b); got != 0 {
		t.Fatalf("no delta: %v", got)
	}
}

func TestParseVolumeAndXset(t *testing.T) {
	pactl := "Volume: front-left: 39322 /  60% / -13.31 dB,   front-right: 39322 /  60% / -13.31 dB\n"
	if v := ParseVolume(pactl); v == nil || *v != 60 {
		t.Fatalf("pactl: %v", v)
	}
	amixer := "  Front Left: Playback 45 [70%] [on]\n"
	if v := ParseVolume(amixer); v == nil || *v != 70 {
		t.Fatalf("amixer: %v", v)
	}
	if ParseVolume("nothing") != nil {
		t.Fatal("expected nil")
	}
	if v := ParseXsetMonitor("DPMS (Energy Star):\n  Monitor is Off\n"); v == nil || *v {
		t.Fatalf("xset off: %v", v)
	}
	if v := ParseXsetMonitor("  Monitor is On\n"); v == nil || !*v {
		t.Fatalf("xset on: %v", v)
	}
	if ParseXsetMonitor("garbage") != nil {
		t.Fatal("expected nil")
	}
}

func TestMaxTempAndDRM(t *testing.T) {
	dir := t.TempDir()
	write := func(p, v string) {
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte(v), 0o644)
	}
	write(filepath.Join(dir, "thermal", "thermal_zone0", "temp"), "45000\n")
	write(filepath.Join(dir, "thermal", "thermal_zone1", "temp"), "51500\n")
	write(filepath.Join(dir, "thermal", "thermal_zone2", "temp"), "garbage\n")
	if v := MaxTemp(filepath.Join(dir, "thermal")); v == nil || *v != 51.5 {
		t.Fatalf("temp %v", v)
	}
	if MaxTemp(filepath.Join(dir, "none")) != nil {
		t.Fatal("expected nil temp")
	}
	write(filepath.Join(dir, "drm", "card0-HDMI-A-1", "status"), "connected\n")
	write(filepath.Join(dir, "drm", "card0-HDMI-A-1", "dpms"), "Off\n")
	write(filepath.Join(dir, "drm", "card0-DP-1", "status"), "disconnected\n")
	write(filepath.Join(dir, "drm", "card0-DP-1", "dpms"), "On\n")
	if v := drmDPMS(filepath.Join(dir, "drm")); v == nil || *v {
		t.Fatalf("drm: %v", v)
	}
}
