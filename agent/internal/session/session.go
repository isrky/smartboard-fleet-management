// Package session finds the active graphical login session (via loginctl)
// and runs helper programs inside it as the logged-in user.
package session

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// ErrNoSession means nobody is logged in graphically (and no greeter display
// could be used).
var ErrNoSession = errors.New("no_active_session")

// Session describes a graphical session.
type Session struct {
	ID       string // logind session id ("" for the greeter fallback)
	User     string
	UID      int
	GID      int
	Type     string // x11 | wayland
	Display  string // X display, e.g. ":0" (also set for Xwayland when known)
	XAuth    string // XAUTHORITY path, may be ""
	Wayland  string // WAYLAND_DISPLAY, may be ""
	DBusAddr string
	Greeter  bool // LightDM greeter display used as root, no user logged in
}

// PathEnv is the PATH used for every helper process.
const PathEnv = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

// ProcRoot is overridable for tests.
var ProcRoot = "/proc"

// LightDMRootAuth is the X authority LightDM uses for the greeter display.
var LightDMRootAuth = "/var/run/lightdm/root/:0"

// Active returns the active graphical user session.
func Active(ctx context.Context) (*Session, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "loginctl", "list-sessions", "--no-legend").Output()
	if err != nil {
		return nil, fmt.Errorf("loginctl list-sessions: %w", err)
	}
	for _, id := range ParseSessionIDs(out) {
		props, err := showSession(ctx, id)
		if err != nil {
			continue
		}
		s, ok := sessionFromProps(id, props)
		if !ok {
			continue
		}
		s.fillEnv()
		return s, nil
	}
	return nil, ErrNoSession
}

// ActiveOrGreeter returns the active user session or, when none exists and
// LightDM's greeter X server is reachable, a root session on :0.
func ActiveOrGreeter(ctx context.Context) (*Session, error) {
	s, err := Active(ctx)
	if err == nil {
		return s, nil
	}
	if _, serr := os.Stat(LightDMRootAuth); serr == nil {
		return &Session{User: "root", Type: "x11", Display: ":0", XAuth: LightDMRootAuth, Greeter: true}, nil
	}
	return nil, err
}

// ParseSessionIDs extracts the first column of `loginctl list-sessions --no-legend`.
func ParseSessionIDs(out []byte) []string {
	var ids []string
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) > 0 {
			ids = append(ids, f[0])
		}
	}
	return ids
}

func showSession(ctx context.Context, id string) (map[string]string, error) {
	out, err := exec.CommandContext(ctx, "loginctl", "show-session", id,
		"-p", "Type", "-p", "Active", "-p", "Name", "-p", "User", "-p", "Display",
		"-p", "Class", "-p", "State", "-p", "Remote", "-p", "Leader").Output()
	if err != nil {
		return nil, err
	}
	return ParseProps(out), nil
}

// ParseProps parses Key=Value lines.
func ParseProps(out []byte) map[string]string {
	m := map[string]string{}
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		if k, v, ok := strings.Cut(sc.Text(), "="); ok {
			m[k] = v
		}
	}
	return m
}

func sessionFromProps(id string, p map[string]string) (*Session, bool) {
	if p["Active"] != "yes" || p["Remote"] == "yes" {
		return nil, false
	}
	if p["Type"] != "x11" && p["Type"] != "wayland" {
		return nil, false
	}
	if c := p["Class"]; c != "" && c != "user" {
		return nil, false // greeter, lock-screen, ...
	}
	if st := p["State"]; st == "closing" {
		return nil, false
	}
	uid, err := strconv.Atoi(p["User"])
	if err != nil || p["Name"] == "" {
		return nil, false
	}
	s := &Session{ID: id, User: p["Name"], UID: uid, GID: uid, Type: p["Type"], Display: p["Display"]}
	if u, err := user.LookupId(strconv.Itoa(uid)); err == nil {
		if g, err := strconv.Atoi(u.Gid); err == nil {
			s.GID = g
		}
	}
	return s, true
}

// fillEnv discovers DISPLAY / XAUTHORITY / WAYLAND_DISPLAY from the
// environment of the user's processes, with sane fallbacks.
func (s *Session) fillEnv() {
	env := findUserEnv(s.UID)
	if s.Display == "" {
		s.Display = env["DISPLAY"]
	}
	if s.Display == "" && s.Type == "x11" {
		s.Display = ":0"
	}
	s.XAuth = env["XAUTHORITY"]
	if s.XAuth == "" {
		if u, err := user.LookupId(strconv.Itoa(s.UID)); err == nil {
			if p := filepath.Join(u.HomeDir, ".Xauthority"); fileExists(p) {
				s.XAuth = p
			}
		}
	}
	s.Wayland = env["WAYLAND_DISPLAY"]
	if s.Type == "wayland" && s.Wayland == "" {
		s.Wayland = "wayland-0"
	}
	s.DBusAddr = fmt.Sprintf("unix:path=/run/user/%d/bus", s.UID)
}

// findUserEnv scans /proc/<pid>/environ of processes owned by uid and
// returns the first environment that has DISPLAY or WAYLAND_DISPLAY set.
func findUserEnv(uid int) map[string]string {
	entries, err := os.ReadDir(ProcRoot)
	if err != nil {
		return nil
	}
	for _, e := range entries {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		dir := filepath.Join(ProcRoot, e.Name())
		fi, err := os.Stat(dir)
		if err != nil {
			continue
		}
		if st, ok := fi.Sys().(*syscall.Stat_t); !ok || int(st.Uid) != uid {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, "environ"))
		if err != nil {
			continue
		}
		env := ParseEnviron(b)
		if env["DISPLAY"] != "" || env["WAYLAND_DISPLAY"] != "" {
			return env
		}
	}
	return nil
}

// ParseEnviron parses a NUL separated environ block.
func ParseEnviron(b []byte) map[string]string {
	m := map[string]string{}
	for kv := range bytes.SplitSeq(b, []byte{0}) {
		if k, v, ok := strings.Cut(string(kv), "="); ok && k != "" {
			m[k] = v
		}
	}
	return m
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// Env returns the environment for a process in this session.
func (s *Session) Env() []string {
	env := []string{"PATH=" + PathEnv, "LANG=C.UTF-8"}
	if s.Greeter {
		env = append(env, "HOME=/root", "USER=root", "LOGNAME=root")
	} else {
		home := "/home/" + s.User
		if u, err := user.LookupId(strconv.Itoa(s.UID)); err == nil {
			home = u.HomeDir
		}
		runtime := fmt.Sprintf("/run/user/%d", s.UID)
		env = append(env,
			"HOME="+home, "USER="+s.User, "LOGNAME="+s.User,
			"XDG_RUNTIME_DIR="+runtime,
			"DBUS_SESSION_BUS_ADDRESS="+s.DBusAddr,
		)
	}
	if s.Display != "" {
		env = append(env, "DISPLAY="+s.Display)
	}
	if s.XAuth != "" {
		env = append(env, "XAUTHORITY="+s.XAuth)
	}
	if s.Wayland != "" {
		env = append(env, "WAYLAND_DISPLAY="+s.Wayland)
	}
	return env
}

// Command prepares cmd to run as the session user (credentials are only
// switched when the agent runs as a different uid, i.e. root).
func (s *Session) Command(ctx context.Context, name string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = s.Env()
	cmd.Dir = "/"
	attr := &syscall.SysProcAttr{Setpgid: true}
	if !s.Greeter && os.Geteuid() == 0 && s.UID != 0 {
		cred := &syscall.Credential{Uid: uint32(s.UID), Gid: uint32(s.GID)}
		if u, err := user.LookupId(strconv.Itoa(s.UID)); err == nil {
			if gids, err := u.GroupIds(); err == nil {
				for _, g := range gids {
					if n, err := strconv.Atoi(g); err == nil {
						cred.Groups = append(cred.Groups, uint32(n))
					}
				}
			}
		}
		attr.Credential = cred
	}
	cmd.SysProcAttr = attr
	// Kill the whole process group on cancellation.
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 3 * time.Second
	return cmd
}

// Output runs a command as the user and returns combined output.
func (s *Session) Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	return s.Command(ctx, name, args...).CombinedOutput()
}

// DisplayServer returns "x11", "wayland" or "none" for the active session.
func DisplayServer(ctx context.Context) string {
	s, err := Active(ctx)
	if err != nil {
		return "none"
	}
	return s.Type
}

// Notify shows a desktop notification in this session via notify-send.
// urgency is low|normal|critical; timeout 0 uses the server default.
func (s *Session) Notify(ctx context.Context, title, body, urgency string, timeout time.Duration) error {
	if s.Greeter {
		return errors.New("no user session for notifications")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	args := []string{"-a", "ETAP Yönetim", "-u", urgency, "-i", "dialog-information"}
	if timeout > 0 {
		args = append(args, "-t", strconv.FormatInt(timeout.Milliseconds(), 10))
	}
	args = append(args, "--", title, EscapeMarkup(body))
	out, err := s.Command(ctx, "notify-send", args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("notify-send: %w: %s", err, bytes.TrimSpace(out))
	}
	return nil
}

// NotifyActive notifies the active user, if any (best effort).
func NotifyActive(ctx context.Context, title, body, urgency string, timeout time.Duration) error {
	s, err := Active(ctx)
	if err != nil {
		return err
	}
	return s.Notify(ctx, title, body, urgency, timeout)
}

// EscapeMarkup escapes text for Pango/notification body markup.
func EscapeMarkup(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}
