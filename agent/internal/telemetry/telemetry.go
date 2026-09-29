// Package telemetry samples live host metrics. Every probe is best effort:
// nullable fields become null on failure, numeric ones fall back to 0, and
// nothing ever panics or blocks for long.
package telemetry

import (
	"bufio"
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

// CPUTimes is the aggregate "cpu" line of /proc/stat.
type CPUTimes struct {
	Idle  uint64 // idle + iowait
	Total uint64
}

// ParseCPUTimes parses the first "cpu " line of /proc/stat content.
func ParseCPUTimes(stat string) (CPUTimes, error) {
	sc := bufio.NewScanner(strings.NewReader(stat))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 5 || f[0] != "cpu" {
			continue
		}
		var t CPUTimes
		// user nice system idle iowait irq softirq steal (guest* already in user/nice)
		for i, s := range f[1:] {
			if i >= 8 {
				break
			}
			v, err := strconv.ParseUint(s, 10, 64)
			if err != nil {
				return CPUTimes{}, err
			}
			t.Total += v
			if i == 3 || i == 4 {
				t.Idle += v
			}
		}
		return t, nil
	}
	return CPUTimes{}, errors.New("no cpu line")
}

// CPUPercent computes utilisation between two samples.
func CPUPercent(prev, cur CPUTimes) float64 {
	dt := float64(cur.Total) - float64(prev.Total)
	if dt <= 0 {
		return 0
	}
	busy := dt - (float64(cur.Idle) - float64(prev.Idle))
	pct := busy / dt * 100
	return float64(int(min(max(pct, 0), 100)*10+0.5)) / 10
}

func readCPUTimes() (CPUTimes, error) {
	b, err := os.ReadFile(sysinfo.ProcRoot + "/stat")
	if err != nil {
		return CPUTimes{}, err
	}
	return ParseCPUTimes(string(b))
}

// Collector keeps the previous CPU sample between calls.
type Collector struct {
	mu       sync.Mutex
	prevCPU  CPUTimes
	havePrev bool
	// SessionFunc finds the active session (overridable in tests).
	SessionFunc func(context.Context) (*session.Session, error)
}

// New returns a collector primed with an initial CPU sample.
func New() *Collector {
	c := &Collector{SessionFunc: session.Active}
	if t, err := readCPUTimes(); err == nil {
		c.prevCPU, c.havePrev = t, true
	}
	return c
}

// Collect samples all metrics.
func (c *Collector) Collect(ctx context.Context) *proto.Telemetry {
	t := &proto.Telemetry{Net: []proto.NetIface{}}

	if cur, err := readCPUTimes(); err == nil {
		c.mu.Lock()
		if !c.havePrev {
			// No baseline yet: take a short one.
			c.mu.Unlock()
			time.Sleep(250 * time.Millisecond)
			c.mu.Lock()
			if nxt, err := readCPUTimes(); err == nil {
				c.prevCPU, cur = cur, nxt
			}
		}
		t.CPUPct = CPUPercent(c.prevCPU, cur)
		c.prevCPU, c.havePrev = cur, true
		c.mu.Unlock()
	}
	t.Load1, _ = sysinfo.Load1()
	t.MemTotalMb, t.MemUsedMb, _ = sysinfo.MemInfo()
	t.DiskTotalGb, t.DiskUsedGb, _ = sysinfo.Disk("/")
	t.UptimeSec, _ = sysinfo.Uptime()
	t.TempC = MaxTemp(sysinfo.SysRoot + "/class/thermal")
	t.Net = Net()

	if sess, err := c.SessionFunc(ctx); err == nil {
		t.ActiveUser = proto.Ptr(sess.User)
		t.VolumePct = Volume(ctx, sess)
		t.ScreenOn = ScreenOn(ctx, sess)
		t.DisplayServer = proto.Ptr(sess.Type)
	} else {
		t.ScreenOn = ScreenOn(ctx, nil)
		t.DisplayServer = proto.Ptr("none")
	}
	return t
}

// MaxTemp returns the highest thermal zone temperature in °C, or nil.
func MaxTemp(dir string) *float64 {
	zones, _ := filepath.Glob(filepath.Join(dir, "thermal_zone*", "temp"))
	var best *float64
	for _, z := range zones {
		v, err := strconv.ParseFloat(sysinfo.ReadTrim(z), 64)
		if err != nil || v <= 0 {
			continue
		}
		c := v / 1000
		if c > 150 { // bogus sensor
			continue
		}
		c = float64(int(c*10+0.5)) / 10
		if best == nil || c > *best {
			best = proto.Ptr(c)
		}
	}
	return best
}

// Net lists interfaces with MAC and first IPv4.
func Net() []proto.NetIface {
	ifs, err := sysinfo.Interfaces()
	out := []proto.NetIface{}
	if err != nil {
		return out
	}
	for _, i := range ifs {
		n := proto.NetIface{Iface: i.Name, MAC: i.MAC}
		if i.IPv4 != nil {
			n.IP = proto.Ptr(i.IPv4.String())
		}
		out = append(out, n)
	}
	return out
}

var pctRe = regexp.MustCompile(`(\d{1,3})%`)

// ParseVolume extracts the first percentage from pactl/amixer output.
func ParseVolume(out string) *float64 {
	m := pctRe.FindStringSubmatch(out)
	if m == nil {
		return nil
	}
	v, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return nil
	}
	return &v
}

// Volume reads the default sink volume via pactl as the user, falling back
// to amixer.
func Volume(ctx context.Context, s *session.Session) *float64 {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if out, err := s.Command(ctx, "pactl", "get-sink-volume", "@DEFAULT_SINK@").Output(); err == nil {
		if v := ParseVolume(string(out)); v != nil {
			return v
		}
	}
	if out, err := s.Command(ctx, "amixer", "get", "Master").Output(); err == nil {
		return ParseVolume(string(out))
	}
	return nil
}

// ScreenOn checks DRM connector DPMS state (works without a session) and
// falls back to `xset q` inside the session.
func ScreenOn(ctx context.Context, s *session.Session) *bool {
	if v := drmDPMS(sysinfo.SysRoot + "/class/drm"); v != nil {
		return v
	}
	if s == nil || s.Type != "x11" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out, err := s.Command(ctx, "xset", "q").Output()
	if err != nil {
		return nil
	}
	return ParseXsetMonitor(string(out))
}

// ParseXsetMonitor interprets the "Monitor is ..." line of `xset q`.
func ParseXsetMonitor(out string) *bool {
	switch {
	case strings.Contains(out, "Monitor is On"):
		return proto.Ptr(true)
	case strings.Contains(out, "Monitor is Off"), strings.Contains(out, "Monitor is in Standby"),
		strings.Contains(out, "Monitor is in Suspend"):
		return proto.Ptr(false)
	case strings.Contains(out, "DPMS is Disabled"):
		return proto.Ptr(true) // DPMS never blanks the panel
	}
	return nil
}

func drmDPMS(dir string) *bool {
	conns, _ := filepath.Glob(filepath.Join(dir, "card*-*"))
	var seen, anyOn bool
	for _, c := range conns {
		if sysinfo.ReadTrim(filepath.Join(c, "status")) != "connected" {
			continue
		}
		if sysinfo.ReadTrim(filepath.Join(c, "enabled")) == "disabled" {
			continue
		}
		switch sysinfo.ReadTrim(filepath.Join(c, "dpms")) {
		case "On":
			seen, anyOn = true, true
		case "Off", "Standby", "Suspend":
			seen = true
		}
	}
	if !seen {
		return nil
	}
	return &anyOn
}
