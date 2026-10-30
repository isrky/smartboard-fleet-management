package exec

import (
	"context"
	"fmt"
	"os/exec"
	"regexp"
	"strings"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
)

// Touch input control.
//
// Classroom boards are touched while an admin drives them remotely, and staff also want to stop
// unsupervised use outside lessons. Both are the same operation: disable the XInput devices that
// report a direct touch class, so the panel stops generating pointer events. The board keeps
// running, the remote desktop keeps working (it does not go through the touch device) and the
// state can be flipped back at any time.

// touchDevice is one XInput touch device.
type touchDevice struct {
	ID   string
	Name string
}

var xinputID = regexp.MustCompile(`id=(\d+)`)

// fallbackTouchName matches boards whose driver exposes no XITouchClass (rare, but some ILITEK
// and HID overlays only report a valuator class). Input devices with these words in their name
// are treated as the touch panel; touchpads and trackpads are deliberately excluded.
var fallbackTouchName = regexp.MustCompile(`(?i)touch\s*screen|touchscreen|touch[-_ ]?panel|digitizer|tablet`)

// touchDevices lists the touch devices of the session's X display.
func touchDevices(ctx context.Context, s *session.Session) ([]touchDevice, error) {
	out, err := s.Output(ctx, "xinput", "list", "--long")
	if err != nil {
		return nil, err
	}
	var devices []touchDevice
	var candidates []touchDevice
	var current *touchDevice
	for _, line := range strings.Split(string(out), "\n") {
		// Device headers are the only lines with an "id=N"; class lines say "Class originated from".
		if m := xinputID.FindStringSubmatch(line); m != nil && strings.Contains(line, "↳") {
			current = &touchDevice{ID: m[1], Name: deviceName(line)}
			candidates = append(candidates, *current)
			continue
		}
		if current != nil && strings.Contains(line, "XITouchClass") {
			devices = append(devices, *current)
			current = nil
		}
	}
	if len(devices) == 0 {
		// No touch class anywhere: fall back to the device names.
		for _, c := range candidates {
			if fallbackTouchName.MatchString(c.Name) {
				devices = append(devices, c)
			}
		}
	}
	return devices, nil
}

// deviceName strips the tree drawing ("⎜   ↳ ") and the id column from an `xinput list` line.
func deviceName(line string) string {
	if i := strings.Index(line, "id="); i >= 0 {
		line = line[:i]
	}
	if i := strings.LastIndex(line, "↳"); i >= 0 {
		line = line[i+len("↳"):]
	}
	return strings.TrimSpace(line)
}

// SetTouch disables (lock) or enables the board's touch devices in an already discovered
// session. Exported because the agent re-applies a persisted lock after a reboot or a login.
func (e *Executor) SetTouch(ctx context.Context, s *session.Session, lock bool) Result {
	if _, err := exec.LookPath("xinput"); err != nil {
		return fail("xinput is not installed; touch cannot be controlled", "", nil)
	}
	devices, err := touchDevices(ctx, s)
	if err != nil {
		return fail("could not list input devices: "+err.Error(), "", nil)
	}
	if len(devices) == 0 {
		return fail("no touch device found on this board", "", nil)
	}
	verb := "enable"
	if lock {
		verb = "disable"
	}
	var log strings.Builder
	names := make([]string, 0, len(devices))
	for _, d := range devices {
		out, code, err := Run(ctx, s.Command(ctx, "xinput", verb, d.ID), nil)
		fmt.Fprintf(&log, "xinput %s %s (%s): exit=%s err=%v %s\n", verb, d.Name, d.ID, exitText(code), err, strings.TrimSpace(out))
		if err != nil {
			continue
		}
		names = append(names, d.Name)
	}
	if len(names) == 0 {
		return fail("could not change the touch state", log.String(), nil)
	}
	state := "enabled"
	if lock {
		state = "disabled"
	}
	return ok(log.String(), nil, map[string]any{"touch": state, "devices": names})
}

// touch runs the touch_lock / touch_unlock command for the active session.
func (e *Executor) touch(ctx context.Context, lock bool) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	return e.SetTouch(ctx, s, lock)
}

// TouchKind reports whether a command kind changes the touch state.
func TouchKind(kind string) (lock bool, ok bool) {
	switch kind {
	case proto.KindTouchLock:
		return true, true
	case proto.KindTouchUnlock:
		return false, true
	}
	return false, false
}
