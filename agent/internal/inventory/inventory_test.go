package inventory

import (
	"reflect"
	"strings"
	"testing"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

func TestParseDpkgQuery(t *testing.T) {
	out := []byte("bash\t5.2.15-2+b7\tii \n" +
		"libreoffice-draw\t4:7.4.7-1\trc \n" +
		"libc6\t2.36-9\tii \n" +
		"libc6\t2.36-9\tii \n" +
		"held\t1.0\thi \n" +
		"broken line\n")
	got := ParseDpkgQuery(out)
	want := PackageMap{"bash": "5.2.15-2+b7", "libc6": "2.36-9", "held": "1.0"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}

func TestDiff(t *testing.T) {
	prev := PackageMap{"bash": "5.2", "firefox-esr": "128.3", "libreoffice-draw": "7.4"}
	cur := PackageMap{"bash": "5.2", "firefox-esr": "128.4", "eta-register": "0.4.2"}
	d := Diff(prev, cur)
	wantInst := []proto.Package{{Name: "eta-register", Version: "0.4.2"}, {Name: "firefox-esr", Version: "128.4"}}
	if d.Full || !reflect.DeepEqual(d.Installed, wantInst) || !reflect.DeepEqual(d.Removed, []string{"libreoffice-draw"}) {
		t.Fatalf("diff %+v", d)
	}
	if !Empty(Diff(cur, cur)) {
		t.Fatal("identical maps produced a diff")
	}
	f := Full(cur)
	if !f.Full || len(f.Installed) != 3 || f.Installed[0].Name != "bash" || f.Removed == nil {
		t.Fatalf("full %+v", f)
	}
}

func TestParseAptUpgradable(t *testing.T) {
	out := []byte("Listing... Done\n" +
		"firefox-esr/stable-security 128.4.0esr-1~deb12u1 amd64 [upgradable from: 128.3.0esr-1~deb12u1]\n" +
		"libssl3/stable-security,stable 3.0.15-1~deb12u1 amd64 [upgradable from: 3.0.14-1~deb12u2]\n" +
		"WARNING: apt does not have a stable CLI interface.\n")
	got := ParseAptUpgradable(out)
	want := []proto.Upgradable{
		{Name: "firefox-esr", Current: "128.3.0esr-1~deb12u1", Candidate: "128.4.0esr-1~deb12u1"},
		{Name: "libssl3", Current: "3.0.14-1~deb12u2", Candidate: "3.0.15-1~deb12u1"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v", got)
	}
}

func TestEtapFromOSRelease(t *testing.T) {
	cases := []struct {
		osr  string
		want string
	}{
		{"PRETTY_NAME=\"Pardus ETAP 23.4\"\nNAME=\"Pardus\"\nVERSION_ID=\"23.4\"\n", "23.4"},
		{"PRETTY_NAME=\"Pardus\"\nNAME=\"Pardus\"\nVARIANT=\"ETAP\"\nVERSION_ID=\"23.2\"\n", "23.2"},
		{"PRETTY_NAME=\"Debian GNU/Linux 12 (bookworm)\"\nVERSION_ID=\"12\"\n", ""},
	}
	for _, c := range cases {
		got := EtapFromOSRelease(sysinfo.ParseOSRelease(strings.NewReader(c.osr)))
		if (got == nil) != (c.want == "") || (got != nil && *got != c.want) {
			t.Errorf("%q: got %v want %q", c.osr, got, c.want)
		}
	}
}

func TestParseCPUModel(t *testing.T) {
	in := "processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Core(TM)  i5-8250U CPU @ 1.60GHz\n"
	if got := ParseCPUModel(in); got != "Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz" {
		t.Fatalf("got %q", got)
	}
}
