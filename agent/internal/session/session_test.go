package session

import (
	"slices"
	"testing"
)

func TestParseSessionIDs(t *testing.T) {
	out := []byte("      2 1000 ogretmen seat0 tty7\n     c1  113 lightdm  seat0 tty7\n")
	if got := ParseSessionIDs(out); !slices.Equal(got, []string{"2", "c1"}) {
		t.Fatalf("got %v", got)
	}
}

func TestSessionFromProps(t *testing.T) {
	props := ParseProps([]byte("Type=x11\nActive=yes\nName=ogretmen\nUser=1000\nDisplay=:0\nClass=user\nState=active\nRemote=no\n"))
	s, ok := sessionFromProps("2", props)
	if !ok || s.User != "ogretmen" || s.UID != 1000 || s.Display != ":0" || s.Type != "x11" {
		t.Fatalf("got %+v %v", s, ok)
	}
	for _, bad := range []string{
		"Type=x11\nActive=yes\nName=lightdm\nUser=113\nClass=greeter\n",
		"Type=tty\nActive=yes\nName=root\nUser=0\nClass=user\n",
		"Type=x11\nActive=no\nName=ogretmen\nUser=1000\nClass=user\n",
		"Type=wayland\nActive=yes\nName=x\nUser=1001\nClass=user\nRemote=yes\n",
	} {
		if _, ok := sessionFromProps("3", ParseProps([]byte(bad))); ok {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestParseEnviron(t *testing.T) {
	env := ParseEnviron([]byte("DISPLAY=:0\x00XAUTHORITY=/home/o/.Xauthority\x00EMPTY=\x00\x00"))
	if env["DISPLAY"] != ":0" || env["XAUTHORITY"] != "/home/o/.Xauthority" {
		t.Fatalf("got %v", env)
	}
}
