package proto

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

const fixtureDir = "../../../protocol/fixtures"

func fixtures(t *testing.T) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(fixtureDir, "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no fixtures found in %s: %v", fixtureDir, err)
	}
	return files
}

func TestFixturesCoverEveryType(t *testing.T) {
	var got []string
	for _, f := range fixtures(t) {
		got = append(got, strings.TrimSuffix(filepath.Base(f), ".json"))
	}
	want := slices.Clone(Types)
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("fixture types %v != Go types %v", got, want)
	}
}

// Every fixture must decode strictly into the Go structs and re-encode to
// semantically equal JSON.
func TestFixtureRoundTrip(t *testing.T) {
	for _, f := range fixtures(t) {
		name := strings.TrimSuffix(filepath.Base(f), ".json")
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(f)
			if err != nil {
				t.Fatal(err)
			}
			// Strict decode of the typed payload with DisallowUnknownFields.
			var env Envelope
			dec := json.NewDecoder(bytes.NewReader(raw))
			dec.DisallowUnknownFields()
			if err := dec.Decode(&env); err != nil {
				t.Fatalf("envelope: %v", err)
			}
			p, ok := newPayload(env.Type)
			if !ok {
				t.Fatalf("unknown type %q", env.Type)
			}
			pd := json.NewDecoder(bytes.NewReader(env.Payload))
			pd.DisallowUnknownFields()
			if err := pd.Decode(p); err != nil {
				t.Fatalf("payload: %v", err)
			}

			msg, err := DecodeStrict(raw)
			if err != nil {
				t.Fatalf("DecodeStrict: %v", err)
			}
			if msg.Type != name {
				t.Fatalf("type %q != file name %q", msg.Type, name)
			}
			out, err := EncodeWith(msg.ID, msg.TS, msg.Payload)
			if err != nil {
				t.Fatal(err)
			}
			var a, b any
			if err := json.Unmarshal(raw, &a); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(out, &b); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(a, b) {
				t.Fatalf("round trip mismatch\n in: %s\nout: %s", raw, out)
			}
		})
	}
}

func TestCmdFixtureArgs(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(fixtureDir, "cmd.json"))
	if err != nil {
		t.Fatal(err)
	}
	msg, err := Decode(raw)
	if err != nil {
		t.Fatal(err)
	}
	cmd := msg.Payload.(*Cmd)
	a, err := ParseArgs(cmd.Kind, cmd.Args)
	if err != nil {
		t.Fatal(err)
	}
	m := a.(*MessageArgs)
	if m.Style != "toast" || m.DurationSec != 10 || m.Title != "Duyuru" {
		t.Fatalf("unexpected args %+v", m)
	}
}

func TestDecodeRejects(t *testing.T) {
	cases := map[string]string{
		"bad json":        `{`,
		"wrong version":   `{"v":2,"type":"heartbeat","id":"x","ts":1,"payload":{"uptimeSec":1}}`,
		"unknown type":    `{"v":1,"type":"nope","id":"x","ts":1,"payload":{}}`,
		"missing field":   `{"v":1,"type":"cmd.result","id":"x","ts":1,"payload":{"commandId":"c","ok":true,"exitCode":0,"output":"","error":null}}`,
		"missing nested":  `{"v":1,"type":"welcome","id":"x","ts":1,"payload":{"serverTime":1,"config":{"heartbeatSec":30}}}`,
		"bad kind":        `{"v":1,"type":"cmd","id":"x","ts":1,"payload":{"commandId":"c","kind":"rm_rf","args":{},"deadline":1}}`,
		"bad uuid":        `{"v":1,"type":"tunnel.open","id":"x","ts":1,"payload":{"sessionId":"nope","kind":"vnc","viewOnly":false}}`,
		"missing payload": `{"v":1,"type":"heartbeat","id":"x","ts":1}`,
		"bad tunnel kind": `{"v":1,"type":"tunnel.open","id":"x","ts":1,"payload":{"sessionId":"6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7","kind":"ssh","viewOnly":false}}`,
		"huge terminal":   `{"v":1,"type":"tunnel.open","id":"x","ts":1,"payload":{"sessionId":"6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7","kind":"pty","viewOnly":false,"cols":5000,"rows":40}}`,
		"bad depth":       `{"v":1,"type":"tunnel.open","id":"x","ts":1,"payload":{"sessionId":"6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7","kind":"vnc","viewOnly":false,"depth":12}}`,
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := Decode([]byte(raw)); !errors.Is(err, ErrProtocol) {
				t.Fatalf("expected protocol error, got %v", err)
			}
		})
	}
}

func TestDecodeLenientIgnoresUnknownFields(t *testing.T) {
	raw := `{"v":1,"type":"heartbeat","id":"x","ts":1,"extra":true,"payload":{"uptimeSec":5,"new":1}}`
	if _, err := Decode([]byte(raw)); err != nil {
		t.Fatalf("lenient decode: %v", err)
	}
	if _, err := DecodeStrict([]byte(raw)); err == nil {
		t.Fatal("strict decode accepted unknown fields")
	}
}

func TestEncodeNormalizesNilSlices(t *testing.T) {
	out, err := Encode(&Inventory{})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(out, []byte("null")) {
		// resolution is the only nullable field in inventory
		if !bytes.Contains(out, []byte(`"resolution":null`)) || bytes.Count(out, []byte("null")) != 1 {
			t.Fatalf("nil slices encoded as null: %s", out)
		}
	}
	if _, err := Decode(out); err != nil {
		t.Fatalf("own encoding does not decode: %v", err)
	}
}

func TestParseArgs(t *testing.T) {
	ok := []struct {
		kind, args string
		check      func(any) bool
	}{
		{KindReboot, `{}`, func(a any) bool { return a.(*PowerArgs).DelaySec == 0 }},
		{KindShutdown, `{"delaySec":30}`, func(a any) bool { return a.(*PowerArgs).DelaySec == 30 }},
		{KindAptUpgrade, `{}`, func(a any) bool { return len(a.(*AptUpgradeArgs).Packages) == 0 }},
		{KindCollectLogs, `{}`, func(a any) bool { return a.(*CollectLogsArgs).SinceHours == 24 }},
		{KindRunScript, `{"scriptId":"s","version":1,"interpreter":"bash","body":"echo","sha256":"` + strings.Repeat("a", 64) + `","signature":"x"}`,
			func(a any) bool { return a.(*RunScriptArgs).TimeoutSec == 300 }},
		{KindAptInstall, `{"packages":["firefox-esr","g++","libc6.1"]}`, nil},
		{KindScreenshot, `{}`, func(a any) bool { return a.(*ScreenshotArgs).Thumb == nil }},
		{KindScreenshot, `{"thumb":{}}`, func(a any) bool {
			t := a.(*ScreenshotArgs).Thumb
			return t != nil && t.Width == 640 && t.Quality == 60
		}},
		{KindScreenshot, `{"thumb":{"width":1280,"quality":72}}`, func(a any) bool {
			t := a.(*ScreenshotArgs).Thumb
			return t != nil && t.Width == 1280 && t.Quality == 72
		}},
		{KindSetPowerSchedule, `{"schedule":null}`, func(a any) bool { return a.(*SetPowerScheduleArgs).Schedule == nil }},
	}
	for _, c := range ok {
		a, err := ParseArgs(c.kind, json.RawMessage(c.args))
		if err != nil {
			t.Errorf("%s %s: %v", c.kind, c.args, err)
			continue
		}
		if c.check != nil && !c.check(a) {
			t.Errorf("%s %s: defaults not applied: %+v", c.kind, c.args, a)
		}
	}
	bad := []struct{ kind, args string }{
		{KindAptInstall, `{"packages":[]}`},
		{KindAptInstall, `{"packages":["foo; rm -rf /"]}`},
		{KindAptInstall, `{"packages":["-oAPT::foo"]}`},
		{KindAptUpgrade, `{"packages":["Bad"]}`},
		{KindMessage, `{"title":"t","body":"b","style":"popup","durationSec":5}`},
		{KindMessage, `{"title":"t","body":"b","style":"toast"}`},
		{KindSetVolume, `{"pct":101}`},
		{KindScreenshot, `{"thumb":{"width":20}}`},
		{KindScreenshot, `{"thumb":{"quality":99}}`},
		{KindSetBrightness, `{}`},
		{KindReboot, `{"delaySec":-1}`},
		{KindAgentUpdate, `{"version":"1","url":"not a url","sha256":"` + strings.Repeat("a", 64) + `","signature":"x"}`},
		{KindSetPowerSchedule, `{"schedule":{"enabled":true,"timezone":"UTC","days":[{"weekday":7,"on":null,"off":null}],"holidays":[]}}`},
		{"format_disk", `{}`},
	}
	for _, c := range bad {
		if _, err := ParseArgs(c.kind, json.RawMessage(c.args)); err == nil {
			t.Errorf("%s %s: expected error", c.kind, c.args)
		}
	}
}

func TestTunnelFrame(t *testing.T) {
	const id = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7"
	frame, err := EncodeTunnelFrame(id, []byte("RFB"))
	if err != nil {
		t.Fatal(err)
	}
	// Byte layout produced by encodeTunnelFrame() in the TS source.
	want := []byte{0x01, 0x6f, 0x1c, 0x2a, 0x3b, 0x4d, 0x5e, 0x4f, 0x60, 0x8a, 0x71, 0x92, 0xb3, 0xc4, 0xd5, 0xe6, 0xf7, 'R', 'F', 'B'}
	if !bytes.Equal(frame, want) {
		t.Fatalf("frame % x != % x", frame, want)
	}
	gotID, data, err := DecodeTunnelFrame(frame)
	if err != nil || gotID != id || string(data) != "RFB" {
		t.Fatalf("decode: %q %q %v", gotID, data, err)
	}
	if _, _, err := DecodeTunnelFrame(frame[:16]); err == nil {
		t.Fatal("short frame accepted")
	}
	bad := slices.Clone(frame)
	bad[0] = 2
	if _, _, err := DecodeTunnelFrame(bad); err == nil {
		t.Fatal("wrong kind accepted")
	}
	// Uppercase ids round-trip to lowercase, like the TS bytesToUuid.
	up, _ := EncodeTunnelFrame(strings.ToUpper(id), nil)
	if gotID, _, _ := DecodeTunnelFrame(up); gotID != id {
		t.Fatalf("uppercase id decoded to %q", gotID)
	}
}

func TestNewIDIsUUIDv4(t *testing.T) {
	id := NewID()
	if !IsUUID(id) || id[14] != '4' {
		t.Fatalf("bad id %q", id)
	}
}

func TestDecodePTYResize(t *testing.T) {
	// Byte layout produced by encodePtyResize(120, 32) in the TS source.
	cols, rows, err := DecodePTYResize([]byte{0x01, 0x00, 0x78, 0x00, 0x20})
	if err != nil || cols != 120 || rows != 32 {
		t.Fatalf("got %d x %d, %v", cols, rows, err)
	}
	for name, b := range map[string][]byte{
		"short":    {0x01, 0x00, 0x78},
		"wrong op": {0x00, 0x00, 0x78, 0x00, 0x20},
		"zero":     {0x01, 0x00, 0x00, 0x00, 0x20},
		"huge":     {0x01, 0xff, 0xff, 0x00, 0x20},
	} {
		if _, _, err := DecodePTYResize(b); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}
