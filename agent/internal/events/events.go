// Package events polls the host for state changes that become protocol
// events: login/logout (active graphical user) and USB insert/remove.
package events

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
)

// USBDevice describes one USB device from /sys/bus/usb/devices.
type USBDevice struct {
	Path      string
	VendorID  string
	ProductID string
	Vendor    string
	Product   string
	Serial    string
	Class     string
}

// Key identifies a device across scans.
func (d USBDevice) Key() string {
	return d.Path + "|" + d.VendorID + ":" + d.ProductID + "|" + d.Serial
}

// Name is a human readable label.
func (d USBDevice) Name() string {
	name := strings.TrimSpace(d.Vendor + " " + d.Product)
	if name == "" {
		name = d.VendorID + ":" + d.ProductID
	}
	return name
}

func (d USBDevice) data() map[string]any {
	return map[string]any{
		"path": d.Path, "vendorId": d.VendorID, "productId": d.ProductID,
		"vendor": d.Vendor, "product": d.Product, "serial": d.Serial, "class": d.Class,
	}
}

// ScanUSB lists USB devices (not interfaces, not root hubs) under dir.
func ScanUSB(dir string) map[string]USBDevice {
	out := map[string]USBDevice{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		name := e.Name()
		if strings.Contains(name, ":") || strings.HasPrefix(name, "usb") {
			continue // interface or root hub
		}
		p := filepath.Join(dir, name)
		vid := sysinfo.ReadTrim(filepath.Join(p, "idVendor"))
		if vid == "" {
			continue
		}
		d := USBDevice{
			Path:      name,
			VendorID:  vid,
			ProductID: sysinfo.ReadTrim(filepath.Join(p, "idProduct")),
			Vendor:    sysinfo.ReadTrim(filepath.Join(p, "manufacturer")),
			Product:   sysinfo.ReadTrim(filepath.Join(p, "product")),
			Serial:    sysinfo.ReadTrim(filepath.Join(p, "serial")),
			Class:     sysinfo.ReadTrim(filepath.Join(p, "bDeviceClass")),
		}
		out[d.Key()] = d
	}
	return out
}

// DiffUSB returns devices added and removed between scans (sorted by path).
func DiffUSB(prev, cur map[string]USBDevice) (added, removed []USBDevice) {
	for k, d := range cur {
		if _, ok := prev[k]; !ok {
			added = append(added, d)
		}
	}
	for k, d := range prev {
		if _, ok := cur[k]; !ok {
			removed = append(removed, d)
		}
	}
	byPath := func(a, b USBDevice) int { return strings.Compare(a.Path, b.Path) }
	slices.SortFunc(added, byPath)
	slices.SortFunc(removed, byPath)
	return added, removed
}

// Watcher polls for USB and login changes and emits events.
type Watcher struct {
	Log         *slog.Logger
	Emit        func(ev *proto.Event)
	USBDir      string
	USBInterval time.Duration
	UserPoll    time.Duration
	ActiveUser  func(ctx context.Context) string // "" if nobody
}

// NewWatcher returns a Watcher with production defaults.
func NewWatcher(log *slog.Logger, emit func(*proto.Event)) *Watcher {
	return &Watcher{
		Log: log, Emit: emit,
		USBDir: sysinfo.SysRoot + "/bus/usb/devices", USBInterval: 5 * time.Second, UserPoll: 10 * time.Second,
		ActiveUser: func(ctx context.Context) string {
			s, err := session.Active(ctx)
			if err != nil {
				return ""
			}
			return s.User
		},
	}
}

// Run polls until ctx is done. The first scan only establishes a baseline.
func (w *Watcher) Run(ctx context.Context) {
	usb := ScanUSB(w.USBDir)
	user := w.ActiveUser(ctx)
	usbT := time.NewTicker(w.USBInterval)
	userT := time.NewTicker(w.UserPoll)
	defer usbT.Stop()
	defer userT.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-usbT.C:
			cur := ScanUSB(w.USBDir)
			added, removed := DiffUSB(usb, cur)
			usb = cur
			for _, d := range added {
				w.Emit(&proto.Event{Kind: proto.EventUSBInsert, Message: d.Name() + " takıldı", Data: d.data()})
			}
			for _, d := range removed {
				w.Emit(&proto.Event{Kind: proto.EventUSBRemove, Message: d.Name() + " çıkarıldı", Data: d.data()})
			}
		case <-userT.C:
			cur := w.ActiveUser(ctx)
			if cur == user {
				continue
			}
			if user != "" {
				w.Emit(&proto.Event{Kind: proto.EventLogout, Message: user + " oturumu kapattı", Data: map[string]any{"user": user}})
			}
			if cur != "" {
				w.Emit(&proto.Event{Kind: proto.EventLogin, Message: cur + " oturum açtı", Data: map[string]any{"user": cur}})
			}
			user = cur
		}
	}
}
