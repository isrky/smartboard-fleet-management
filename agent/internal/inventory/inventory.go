// Package inventory gathers hardware facts, the dpkg package list (full or
// as a diff against what was last sent) and pending apt upgrades.
package inventory

import (
	"bufio"
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

// DpkgStatusPath changes whenever packages are installed/removed.
const DpkgStatusPath = "/var/lib/dpkg/status"

// PackageMap maps package name -> version.
type PackageMap map[string]string

// Hardware collects DMI and host facts. resolution is looked up via xrandr
// in the active session, falling back to the preferred DRM mode.
func Hardware(ctx context.Context, sess *session.Session) proto.Hardware {
	dmi := sysinfo.SysRoot + "/class/dmi/id/"
	first := func(names ...string) string {
		for _, n := range names {
			if v := cleanDMI(sysinfo.ReadTrim(dmi + n)); v != "" {
				return v
			}
		}
		return "unknown"
	}
	h := proto.Hardware{
		Vendor:   first("sys_vendor", "board_vendor"),
		Model:    first("product_name", "board_name"),
		Serial:   first("product_serial", "board_serial", "chassis_serial"),
		CPUModel: CPUModel(),
		CPUCores: runtime.NumCPU(),
	}
	h.MemTotalMb, _, _ = sysinfo.MemInfo()
	h.DiskTotalGb, _, _ = sysinfo.Disk("/")
	h.Resolution = Resolution(ctx, sess)
	return h
}

// Serial returns the DMI serial or "" (used for enrollment).
func Serial() string {
	for _, n := range []string{"product_serial", "board_serial", "chassis_serial"} {
		if v := cleanDMI(sysinfo.ReadTrim(sysinfo.SysRoot + "/class/dmi/id/" + n)); v != "" {
			return v
		}
	}
	return ""
}

// cleanDMI drops the placeholder strings OEMs love to ship.
func cleanDMI(v string) string {
	switch strings.ToLower(v) {
	case "", "to be filled by o.e.m.", "default string", "not specified", "system serial number",
		"none", "0", "0123456789", "123456789", "00000000", "default", "oem",
		"system product name", "system manufacturer":
		return ""
	}
	return v
}

// CPUModel returns the "model name" from /proc/cpuinfo.
func CPUModel() string {
	b, err := os.ReadFile(sysinfo.ProcRoot + "/cpuinfo")
	if err != nil {
		return "unknown"
	}
	return ParseCPUModel(string(b))
}

// ParseCPUModel extracts the first model name line.
func ParseCPUModel(cpuinfo string) string {
	sc := bufio.NewScanner(strings.NewReader(cpuinfo))
	for sc.Scan() {
		k, v, ok := strings.Cut(sc.Text(), ":")
		if ok && strings.TrimSpace(k) == "model name" {
			return strings.Join(strings.Fields(v), " ")
		}
	}
	return "unknown"
}

var xrandrCurrent = regexp.MustCompile(`current (\d+) x (\d+)`)

// Resolution returns "WxH" of the current screen or nil.
func Resolution(ctx context.Context, sess *session.Session) *string {
	if sess != nil && sess.Type == "x11" {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		if out, err := sess.Command(ctx, "xrandr", "-q").Output(); err == nil {
			if m := xrandrCurrent.FindStringSubmatch(string(out)); m != nil {
				return proto.Ptr(m[1] + "x" + m[2])
			}
		}
	}
	// DRM: first line of `modes` is the preferred mode of a connected output.
	conns, _ := filepath.Glob(sysinfo.SysRoot + "/class/drm/card*-*")
	for _, c := range conns {
		if sysinfo.ReadTrim(filepath.Join(c, "status")) != "connected" {
			continue
		}
		modes := sysinfo.ReadTrim(filepath.Join(c, "modes"))
		if line, _, _ := strings.Cut(modes, "\n"); line != "" {
			return proto.Ptr(strings.TrimSuffix(line, "i"))
		}
	}
	return nil
}

var versionRe = regexp.MustCompile(`\d+(?:\.\d+)+|\d+`)

// EtapCandidateFiles and EtapCandidatePackages are probed (in order) when
// os-release does not identify ETAP. Best effort: the exact layout differs
// between ETAP releases.
var (
	EtapCandidateFiles = []string{
		"/etc/etap-release", "/etc/etap_version", "/etc/etap-version",
		"/etc/pardus/etap-release", "/etc/pardus/etap-version", "/etc/pardus-etap-release",
	}
	EtapCandidatePackages = []string{"eta-meta", "etap-meta", "eta-desktop", "eta-common", "pardus-etap"}
)

// EtapVersion returns the ETAP release (e.g. "23.4") or nil.
func EtapVersion(ctx context.Context, osr map[string]string) *string {
	if v := EtapFromOSRelease(osr); v != nil {
		return v
	}
	for _, f := range EtapCandidateFiles {
		if m := versionRe.FindString(sysinfo.ReadTrim(f)); m != "" {
			return proto.Ptr(m)
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "dpkg-query", "-W", "-f=${Package}\t${Version}\t${db:Status-Abbrev}\n", "eta-*", "etap-*", "pardus-etap*").Output()
	if err != nil && len(out) == 0 {
		return nil
	}
	pk := ParseDpkgQuery(out)
	for _, name := range EtapCandidatePackages {
		if v, ok := pk[name]; ok {
			return proto.Ptr(v)
		}
	}
	return nil
}

// EtapFromOSRelease recognises ETAP in os-release fields.
func EtapFromOSRelease(osr map[string]string) *string {
	for _, k := range []string{"PRETTY_NAME", "NAME", "VARIANT", "VARIANT_ID", "ID"} {
		if strings.Contains(strings.ToLower(osr[k]), "etap") {
			if m := versionRe.FindString(osr["PRETTY_NAME"]); m != "" {
				return proto.Ptr(m)
			}
			if v := osr["VERSION_ID"]; v != "" {
				return proto.Ptr(v)
			}
			return nil
		}
	}
	return nil
}

// InstalledPackages returns installed packages from dpkg-query.
func InstalledPackages(ctx context.Context) (PackageMap, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "dpkg-query", "-W", "-f=${Package}\t${Version}\t${db:Status-Abbrev}\n").Output()
	if err != nil {
		return nil, err
	}
	return ParseDpkgQuery(out), nil
}

// ParseDpkgQuery parses "name\tversion\tstatus" lines, keeping installed
// ("ii"/"hi") packages only. Multi-arch duplicates keep the first version.
func ParseDpkgQuery(out []byte) PackageMap {
	m := PackageMap{}
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		f := strings.Split(sc.Text(), "\t")
		if len(f) < 3 || f[0] == "" || f[1] == "" {
			continue
		}
		st := strings.TrimSpace(f[2])
		if len(st) < 2 || st[1] != 'i' {
			continue
		}
		if _, ok := m[f[0]]; !ok {
			m[f[0]] = f[1]
		}
	}
	return m
}

// Full returns a packages payload listing everything.
func Full(cur PackageMap) proto.Packages {
	p := proto.Packages{Full: true, Installed: make([]proto.Package, 0, len(cur)), Removed: []string{}}
	for n, v := range cur {
		p.Installed = append(p.Installed, proto.Package{Name: n, Version: v})
	}
	slices.SortFunc(p.Installed, func(a, b proto.Package) int { return strings.Compare(a.Name, b.Name) })
	return p
}

// Diff returns packages added or whose version changed, and removed names.
func Diff(prev, cur PackageMap) proto.Packages {
	p := proto.Packages{Installed: []proto.Package{}, Removed: []string{}}
	for n, v := range cur {
		if pv, ok := prev[n]; !ok || pv != v {
			p.Installed = append(p.Installed, proto.Package{Name: n, Version: v})
		}
	}
	for n := range prev {
		if _, ok := cur[n]; !ok {
			p.Removed = append(p.Removed, n)
		}
	}
	slices.SortFunc(p.Installed, func(a, b proto.Package) int { return strings.Compare(a.Name, b.Name) })
	slices.Sort(p.Removed)
	return p
}

// Empty reports whether a diff carries no changes.
func Empty(p proto.Packages) bool {
	return !p.Full && len(p.Installed) == 0 && len(p.Removed) == 0
}

// Upgradable runs `apt list --upgradable` (no apt-get update; uses the
// current package lists).
func Upgradable(ctx context.Context) []proto.Upgradable {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "apt", "list", "--upgradable")
	cmd.Env = []string{"PATH=" + session.PathEnv, "LC_ALL=C"}
	out, err := cmd.Output()
	if err != nil && len(out) == 0 {
		return []proto.Upgradable{}
	}
	return ParseAptUpgradable(out)
}

var aptListRe = regexp.MustCompile(`^([^/\s]+)/\S*\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]`)

// ParseAptUpgradable parses `apt list --upgradable` output.
func ParseAptUpgradable(out []byte) []proto.Upgradable {
	res := []proto.Upgradable{}
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		m := aptListRe.FindStringSubmatch(strings.TrimSpace(sc.Text()))
		if m == nil {
			continue
		}
		res = append(res, proto.Upgradable{Name: m[1], Candidate: m[2], Current: m[3]})
	}
	return res
}

// DpkgStamp returns the mtime of the dpkg status file (zero on error).
func DpkgStamp() time.Time {
	fi, err := os.Stat(DpkgStatusPath)
	if err != nil {
		return time.Time{}
	}
	return fi.ModTime()
}
