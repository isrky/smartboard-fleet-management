package exec

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"syscall"

	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

// MagicPacket builds a Wake-on-LAN packet: 6×0xFF followed by the MAC 16 times.
func MagicPacket(mac string) ([]byte, error) {
	hw, err := net.ParseMAC(strings.TrimSpace(mac))
	if err != nil || len(hw) != 6 {
		return nil, fmt.Errorf("invalid MAC %q", mac)
	}
	pkt := bytes.Repeat([]byte{0xff}, 6)
	for range 16 {
		pkt = append(pkt, hw...)
	}
	return pkt, nil
}

// WoLPorts are the UDP ports magic packets are sent to.
var WoLPorts = []int{9, 7}

// broadcastAddr returns the directed broadcast of an IPv4 network.
func broadcastAddr(ip net.IP, mask net.IPMask) net.IP {
	ip4 := ip.To4()
	if ip4 == nil || len(mask) != 4 {
		return nil
	}
	out := make(net.IP, 4)
	for i := range 4 {
		out[i] = ip4[i] | ^mask[i]
	}
	return out
}

// SendWoL sends magic packets for every MAC out of every up, non-loopback
// IPv4 interface, to 255.255.255.255 and the subnet broadcast on ports 9 and 7.
func SendWoL(ctx context.Context, macs []string) (string, error) {
	var pkts [][]byte
	for _, m := range macs {
		p, err := MagicPacket(m)
		if err != nil {
			return "", err
		}
		pkts = append(pkts, p)
	}
	ifs, err := sysinfo.Interfaces()
	if err != nil {
		return "", err
	}
	var log strings.Builder
	sent := 0
	for _, ifc := range ifs {
		if !ifc.Up || ifc.IPv4 == nil {
			continue
		}
		dests := []net.IP{net.IPv4bcast}
		if b := broadcastAddr(ifc.IPv4, ifc.Mask); b != nil && !b.Equal(net.IPv4bcast) {
			dests = append(dests, b)
		}
		name := ifc.Name
		lc := net.ListenConfig{Control: func(_, _ string, c syscall.RawConn) error {
			var serr error
			_ = c.Control(func(fd uintptr) {
				// Requires CAP_NET_RAW (root); ignore failures and rely on the source address.
				_ = syscall.SetsockoptString(int(fd), syscall.SOL_SOCKET, syscall.SO_BINDTODEVICE, name)
				serr = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_BROADCAST, 1)
			})
			return serr
		}}
		pc, err := lc.ListenPacket(ctx, "udp4", net.JoinHostPort(ifc.IPv4.String(), "0"))
		if err != nil {
			fmt.Fprintf(&log, "%s: %v\n", name, err)
			continue
		}
		for _, pkt := range pkts {
			for _, d := range dests {
				for _, port := range WoLPorts {
					if _, err := pc.WriteTo(pkt, &net.UDPAddr{IP: d, Port: port}); err != nil {
						fmt.Fprintf(&log, "%s -> %s:%d: %v\n", name, d, port, err)
						continue
					}
					sent++
				}
			}
		}
		pc.Close()
		fmt.Fprintf(&log, "%s: sent to %v\n", name, dests)
	}
	if sent == 0 {
		return log.String(), errors.New("no packets sent (no usable interface)")
	}
	return fmt.Sprintf("%d packets sent for %d MAC(s)\n%s", sent, len(macs), log.String()), nil
}
