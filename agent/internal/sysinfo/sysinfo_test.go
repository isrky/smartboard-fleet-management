package sysinfo

import (
	"os"
	"path/filepath"
	"testing"
)

func TestIsPhysical(t *testing.T) {
	root := t.TempDir()
	old := SysRoot
	SysRoot = root
	t.Cleanup(func() { SysRoot = old })

	for _, dir := range []string{"class/net/enp1s0/device", "class/net/docker0"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if !IsPhysical("enp1s0") {
		t.Error("enp1s0 should be physical")
	}
	if IsPhysical("docker0") || IsPhysical("missing") {
		t.Error("docker0/missing should not be physical")
	}
}
