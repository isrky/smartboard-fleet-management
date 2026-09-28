// Package sysinfo reads basic host facts straight from /proc, /sys and
// statfs. It is shared by telemetry, inventory and the agent core.
package sysinfo

import (
	"bufio"
	"errors"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// ProcRoot and SysRoot can be overridden in tests.
var (
	ProcRoot = "/proc"
	SysRoot  = "/sys"
	EtcRoot  = "/etc"
)

// MemInfo returns total and used memory in MiB (used = total - available).
func MemInfo() (totalMb, usedMb float64, err error) {
	f, err := os.Open(ProcRoot + "/meminfo")
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()
	return ParseMemInfo(f)
}

// ParseMemInfo parses /proc/meminfo content.
func ParseMemInfo(r io.Reader) (totalMb, usedMb float64, err error) {
	vals := map[string]float64{}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		k, v, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		fields := strings.Fields(v)
		if len(fields) == 0 {
			continue
		}
		n, err := strconv.ParseFloat(fields[0], 64)
		if err != nil {
			continue
		}
		vals[k] = n // kB
	}
	total, ok := vals["MemTotal"]
	if !ok {
		return 0, 0, errors.New("meminfo: no MemTotal")
	}
	avail, ok := vals["MemAvailable"]
	if !ok {
		avail = vals["MemFree"] + vals["Buffers"] + vals["Cached"]
	}
	return round1(total / 1024), round1((total - avail) / 1024), nil
}

// Disk returns total and used GiB of the filesystem containing path.
func Disk(path string) (totalGb, usedGb float64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	bs := float64(st.Bsize)
	total := float64(st.Blocks) * bs
	used := total - float64(st.Bfree)*bs
	const gib = 1 << 30
	return round1(total / gib), round1(used / gib), nil
}

// Uptime returns seconds since boot from /proc/uptime.
func Uptime() (float64, error) {
	b, err := os.ReadFile(ProcRoot + "/uptime")
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return 0, errors.New("uptime: empty")
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	return float64(int64(v)), err
}

// BootTime returns the boot time from the btime line of /proc/stat.
func BootTime() (time.Time, error) {
	f, err := os.Open(ProcRoot + "/stat")
	if err != nil {
		return time.Time{}, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if rest, ok := strings.CutPrefix(sc.Text(), "btime "); ok {
			n, err := strconv.ParseInt(strings.TrimSpace(rest), 10, 64)
			if err != nil {
				return time.Time{}, err
			}
			return time.Unix(n, 0), nil
		}
	}
	return time.Time{}, errors.New("stat: no btime")
}

// Load1 returns the 1-minute load average.
func Load1() (float64, error) {
	b, err := os.ReadFile(ProcRoot + "/loadavg")
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return 0, errors.New("loadavg: empty")
	}
	return strconv.ParseFloat(fields[0], 64)
}

// Kernel returns the running kernel release (uname -r).
func Kernel() string {
	b, err := os.ReadFile(ProcRoot + "/sys/kernel/osrelease")
	if err != nil {
		return "unknown"
	}
	return strings.TrimSpace(string(b))
}

// Hostname returns the host name or "unknown".
func Hostname() string {
	h, err := os.Hostname()
	if err != nil || h == "" {
		return "unknown"
	}
	return h
}

// OSRelease parses /etc/os-release (falling back to /usr/lib/os-release).
func OSRelease() map[string]string {
	for _, p := range []string{EtcRoot + "/os-release", "/usr/lib/os-release"} {
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		defer f.Close()
		return ParseOSRelease(f)
	}
	return map[string]string{}
}

// ParseOSRelease parses KEY=value lines, stripping shell quotes.
func ParseOSRelease(r io.Reader) map[string]string {
	out := map[string]string{}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		if uq, err := strconv.Unquote(v); err == nil {
			v = uq
		} else {
			v = strings.Trim(v, `"'`)
		}
		out[k] = v
	}
	return out
}

// ReadTrim reads a small sysfs-style file and trims whitespace.
func ReadTrim(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// Iface is a non-loopback network interface with a MAC address.
type Iface struct {
	Name string
	MAC  string
	IPv4 net.IP // first IPv4 address or nil
	Mask net.IPMask
	Up   bool
}

// Interfaces lists physical-looking interfaces (non-loopback, with a MAC).
func Interfaces() ([]Iface, error) {
	ifs, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	var out []Iface
	for _, ifc := range ifs {
		if ifc.Flags&net.FlagLoopback != 0 || len(ifc.HardwareAddr) != 6 {
			continue
		}
		it := Iface{Name: ifc.Name, MAC: ifc.HardwareAddr.String(), Up: ifc.Flags&net.FlagUp != 0}
		if addrs, err := ifc.Addrs(); err == nil {
			for _, a := range addrs {
				if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil {
					it.IPv4, it.Mask = ipn.IP.To4(), ipn.Mask
					break
				}
			}
		}
		out = append(out, it)
	}
	return out, nil
}

// IsPhysical reports whether an interface is backed by a device (a real NIC),
// as opposed to a bridge, veth, tun or other virtual interface.
func IsPhysical(name string) bool {
	_, err := os.Stat(SysRoot + "/class/net/" + name + "/device")
	return err == nil
}

func round1(v float64) float64 { return float64(int64(v*10+0.5)) / 10 }
