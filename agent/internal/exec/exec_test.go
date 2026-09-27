package exec

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/sig"
)

func TestMagicPacket(t *testing.T) {
	pkt, err := MagicPacket("00:1a:2B:3c:4d:5e")
	if err != nil {
		t.Fatal(err)
	}
	if len(pkt) != 102 {
		t.Fatalf("len %d", len(pkt))
	}
	if !bytes.Equal(pkt[:6], []byte{0xff, 0xff, 0xff, 0xff, 0xff, 0xff}) {
		t.Fatalf("header % x", pkt[:6])
	}
	mac := []byte{0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e}
	for i := range 16 {
		if !bytes.Equal(pkt[6+i*6:12+i*6], mac) {
			t.Fatalf("repetition %d: % x", i, pkt[6+i*6:12+i*6])
		}
	}
	if _, err := MagicPacket("00-1A-2B-3C-4D-5E"); err != nil {
		t.Fatalf("dash form: %v", err)
	}
	for _, bad := range []string{"", "zz:zz:zz:zz:zz:zz", "00:1a:2b:3c:4d", "00:00:00:00:fe:80:00:00:00:00:00:00:00:00:00:01"} {
		if _, err := MagicPacket(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	b := broadcastAddr([]byte{10, 12, 3, 45}, []byte{255, 255, 252, 0})
	if b.String() != "10.12.3.255" {
		t.Fatalf("broadcast %s", b)
	}
}

func TestTruncate(t *testing.T) {
	short := "hello"
	if Truncate(short, 100) != short {
		t.Fatal("short string changed")
	}
	long := strings.Repeat("ğ", 50000) // 2 bytes each = 100000 bytes
	got := Truncate(long, MaxOutput)
	if len(got) > MaxOutput || !utf8.ValidString(got) || !strings.HasPrefix(got, "[... ") || !strings.HasSuffix(got, "ğğ") {
		t.Fatalf("bad truncation: len=%d prefix=%q", len(got), got[:30])
	}
	tb := &TailBuffer{Max: 1000}
	for i := range 500 {
		_, _ = tb.Write([]byte(strings.Repeat("x", 9) + string(rune('0'+i%10))))
	}
	s := tb.String()
	if len(s) > 1000 || !strings.HasSuffix(s, "xxxxxxxxx9") || !strings.Contains(s, "truncated") {
		t.Fatalf("tail buffer: len=%d %q", len(s), s[:40])
	}
}

func TestParseAptStatus(t *testing.T) {
	st, ok := ParseAptStatus("pmstatus:firefox-esr:50.0000:Unpacking firefox-esr (amd64): x")
	if !ok || st.Phase != "pmstatus" || st.Package != "firefox-esr" || st.Pct != 50 || st.Message != "Unpacking firefox-esr (amd64): x" {
		t.Fatalf("got %+v %v", st, ok)
	}
	if _, ok := ParseAptStatus("pmerror:foo:1:bad"); ok {
		t.Fatal("pmerror accepted as progress")
	}
	if got := (aptSpan{40, 100}).at(50); got != 70 {
		t.Fatalf("span %v", got)
	}
	var got []float64
	pt := &progressThrottle{emit: func(p float64, _ string) { got = append(got, p) }}
	pt.report(10, "a")
	pt.report(11, "b") // too soon
	if len(got) != 1 {
		t.Fatalf("throttle: %v", got)
	}
}

func TestScaleBrightness(t *testing.T) {
	cases := [][3]int{{0, 255, 0}, {100, 255, 255}, {50, 255, 128}, {1, 7, 1}, {50, 120000, 60000}}
	for _, c := range cases {
		if got := ScaleBrightness(c[0], c[1]); got != c[2] {
			t.Errorf("ScaleBrightness(%d,%d)=%d want %d", c[0], c[1], got, c[2])
		}
	}
}

func newTestExecutor(t *testing.T, pub ed25519.PublicKey, now time.Time) *Executor {
	bash, _ := exec.LookPath("bash")
	return New(Deps{
		Interpreters: map[string]string{"bash": bash},
		ScriptPATH:   os.Getenv("PATH"),
		SigningKey:   func() string { return base64.StdEncoding.EncodeToString(pub) },
		ScriptDir:    t.TempDir(),
		Now:          func() time.Time { return now },
	})
}

func cmdOf(kind string, args any, deadline int64) *proto.Cmd {
	raw, _ := json.Marshal(args)
	return &proto.Cmd{CommandID: "c1", Kind: kind, Args: raw, Deadline: deadline}
}

func TestExecuteValidation(t *testing.T) {
	now := time.UnixMilli(1790000000000)
	e := newTestExecutor(t, nil, now)
	res := e.Execute(t.Context(), cmdOf(proto.KindReboot, map[string]any{}, now.UnixMilli()-1))
	if res.OK || res.Error == nil || *res.Error != "expired" || res.CommandID != "c1" {
		t.Fatalf("expired: %+v", res)
	}
	res = e.Execute(t.Context(), cmdOf(proto.KindSetVolume, map[string]any{"pct": 300}, 0))
	if res.OK || res.Error == nil || !strings.Contains(*res.Error, "pct") {
		t.Fatalf("bad args: %+v", res)
	}
	res = e.Execute(t.Context(), cmdOf("format_disk", map[string]any{}, 0))
	if res.OK {
		t.Fatalf("unknown kind: %+v", res)
	}
	res = e.Execute(t.Context(), cmdOf(proto.KindAptInstall, map[string]any{"packages": []string{"vim; reboot"}}, 0))
	if res.OK {
		t.Fatalf("bad package name accepted: %+v", res)
	}
	// reboot: result first, action deferred.
	res = e.Execute(t.Context(), cmdOf(proto.KindReboot, map[string]any{"delaySec": 0}, now.UnixMilli()+1000))
	if !res.OK || res.After == nil {
		t.Fatalf("reboot: %+v", res)
	}
}

func TestRunScript(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash not available")
	}
	pub, priv, _ := ed25519.GenerateKey(nil)
	e := newTestExecutor(t, pub, time.Now())
	e.Deps.SigningKey = func() string { return base64.StdEncoding.EncodeToString(pub) }

	mk := func(body string, timeout int) map[string]any {
		d, s := sig.Sign(priv, []byte(body))
		return map[string]any{"scriptId": "s1", "version": 1, "interpreter": "bash", "body": body, "sha256": d, "signature": s, "timeoutSec": timeout}
	}
	res := e.Execute(t.Context(), cmdOf(proto.KindRunScript, mk("echo merhaba; echo err >&2; exit 3", 10), 0))
	if res.OK || res.ExitCode == nil || *res.ExitCode != 3 || !strings.Contains(res.Output, "merhaba") || !strings.Contains(res.Output, "err") {
		t.Fatalf("script result %+v", res)
	}
	res = e.Execute(t.Context(), cmdOf(proto.KindRunScript, mk("echo ok", 10), 0))
	if !res.OK || *res.ExitCode != 0 || res.Output != "ok\n" {
		t.Fatalf("ok script %+v", res)
	}
	// Tampered body.
	a := mk("echo ok", 10)
	a["body"] = "rm -rf /tmp/nothing"
	res = e.Execute(t.Context(), cmdOf(proto.KindRunScript, a, 0))
	if res.OK || !strings.Contains(*res.Error, "rejected") {
		t.Fatalf("tampered script ran: %+v", res)
	}
	// Timeout kills the process group.
	start := time.Now()
	res = e.Execute(t.Context(), cmdOf(proto.KindRunScript, mk("sleep 30 & sleep 30", 1), 0))
	if res.OK || *res.Error != "timeout" || time.Since(start) > 10*time.Second {
		t.Fatalf("timeout: %+v after %v", res, time.Since(start))
	}
}

func TestCancel(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash not available")
	}
	pub, priv, _ := ed25519.GenerateKey(nil)
	e := newTestExecutor(t, pub, time.Now())
	d, s := sig.Sign(priv, []byte("sleep 20"))
	c := cmdOf(proto.KindRunScript, map[string]any{"scriptId": "s", "version": 1, "interpreter": "bash", "body": "sleep 20", "sha256": d, "signature": s}, 0)
	done := make(chan Result, 1)
	go func() { done <- e.Execute(context.Background(), c) }()
	deadline := time.Now().Add(5 * time.Second)
	for !e.Cancel("c1") {
		if time.Now().After(deadline) {
			t.Fatal("command never registered")
		}
		time.Sleep(10 * time.Millisecond)
	}
	select {
	case res := <-done:
		if res.OK {
			t.Fatalf("cancelled command succeeded: %+v", res)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("cancel did not stop the command")
	}
}
