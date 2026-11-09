// Package exec executes the closed command catalog. Each command gets its
// own timeout; apt commands are serialized. Execute never panics: every
// failure becomes a cmd.result with ok=false.
package exec

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	osexec "os/exec"
	"os/user"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
	"github.com/smartboard-fleet/agent/internal/sig"
	"github.com/smartboard-fleet/agent/internal/sysinfo"
	"github.com/smartboard-fleet/agent/internal/update"
)

// noSessionMsg is what every session-dependent command reports when the board sits at the
// login screen: the old "no_active_session" code told the user nothing.
const noSessionMsg = "no active user session on this board: nobody is logged in"

// Result is a cmd.result payload plus an optional action to run after the
// result has been delivered (reboot, shutdown, agent restart).
type Result struct {
	proto.CmdResult
	After func()
}

// Deps are the executor's collaborators (injected for testability).
type Deps struct {
	Log *slog.Logger
	// Session returns the active user session (session.Active by default).
	Session func(ctx context.Context) (*session.Session, error)
	// Display returns a session usable for X11 work, including the greeter.
	Display func(ctx context.Context) (*session.Session, error)
	// SigningKey returns the current base64 signing public key.
	SigningKey func() string
	// Progress reports cmd.progress.
	Progress func(commandID string, pct float64, msg string)
	// AfterApt is called (in a goroutine) after any apt command.
	AfterApt func()
	// SetPowerSchedule persists and applies a new schedule.
	SetPowerSchedule func(*proto.PowerSchedule) error
	// PowerAction performs "reboot" or "poweroff" (after the result was sent).
	PowerAction func(kind string)
	Updater     *update.Updater
	// Restart restarts the agent service after an update.
	Restart func(ctx context.Context) error
	// ScriptDir holds temporary run_script files (0700).
	ScriptDir string
	// Now is the clock (for deadline checks).
	Now func() time.Time
	// Interpreters maps run_script interpreter names to absolute paths.
	Interpreters map[string]string
	// ScriptPATH is the PATH given to scripts (default session.PathEnv).
	ScriptPATH string
}

// Executor runs commands.
type Executor struct {
	Deps
	aptMu   sync.Mutex
	mu      sync.Mutex
	running map[string]context.CancelFunc

	// Short-lived memo for Display(): the live preview asks for a frame twice a second and
	// loginctl (two subprocesses) should not be paid on every capture.
	sessMu  sync.Mutex
	sessAt  time.Time
	sess    *session.Session
	sessErr error
}

// New creates an Executor with defaults filled in.
func New(d Deps) *Executor {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Session == nil {
		d.Session = session.Active
	}
	if d.Display == nil {
		d.Display = session.ActiveOrGreeter
	}
	if d.SigningKey == nil {
		d.SigningKey = func() string { return "" }
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.Interpreters == nil {
		d.Interpreters = map[string]string{"bash": "/bin/bash", "python3": "/usr/bin/python3"}
	}
	if d.ScriptPATH == "" {
		d.ScriptPATH = session.PathEnv
	}
	if d.ScriptDir == "" {
		d.ScriptDir = filepath.Join(os.TempDir(), "etap-agent-scripts")
	}
	return &Executor{Deps: d, running: map[string]context.CancelFunc{}}
}

// Timeout returns the per-kind execution timeout.
func Timeout(kind string, args any) time.Duration {
	switch kind {
	case proto.KindAptInstall, proto.KindAptRemove:
		return time.Hour
	case proto.KindAptUpgrade:
		return 2 * time.Hour
	case proto.KindRunScript:
		if a, ok := args.(*proto.RunScriptArgs); ok {
			return time.Duration(a.TimeoutSec)*time.Second + 10*time.Second
		}
	case proto.KindAgentUpdate:
		return 15 * time.Minute
	case proto.KindCollectLogs:
		return 2 * time.Minute
	case proto.KindScreenshot, proto.KindMessage:
		return 60 * time.Second
	case proto.KindPushFile, proto.KindPlayVideo:
		// Files and videos can be a few hundred MB on a slow school uplink.
		return 30 * time.Minute
	case proto.KindPlayVideoURL:
		return 60 * time.Second
	}
	return 30 * time.Second
}

func ok(output string, code *int, data map[string]any) Result {
	return Result{CmdResult: proto.CmdResult{OK: true, ExitCode: code, Output: Truncate(output, MaxOutput), Data: data}}
}

func fail(msg, output string, code *int) Result {
	return Result{CmdResult: proto.CmdResult{OK: false, ExitCode: code, Output: Truncate(output, MaxOutput), Error: proto.Ptr(msg)}}
}

// Cancel cancels a running command; it reports whether one was found.
func (e *Executor) Cancel(commandID string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	if c, ok := e.running[commandID]; ok {
		c()
		return true
	}
	return false
}

// Execute runs one command to completion.
func (e *Executor) Execute(ctx context.Context, cmd *proto.Cmd) (res Result) {
	defer func() {
		if r := recover(); r != nil {
			e.Log.Error("command panicked", "kind", cmd.Kind, "commandId", cmd.CommandID, "panic", r)
			res = fail(fmt.Sprintf("internal error: %v", r), "", nil)
		}
		res.CommandID = cmd.CommandID
	}()

	if cmd.Deadline > 0 && e.Now().UnixMilli() > cmd.Deadline {
		return fail("expired", "", nil)
	}
	args, err := proto.ParseArgs(cmd.Kind, cmd.Args)
	if err != nil {
		return fail(err.Error(), "", nil)
	}

	ctx, cancel := context.WithTimeout(ctx, Timeout(cmd.Kind, args))
	defer cancel()
	e.mu.Lock()
	e.running[cmd.CommandID] = cancel
	e.mu.Unlock()
	defer func() {
		e.mu.Lock()
		delete(e.running, cmd.CommandID)
		e.mu.Unlock()
	}()

	switch cmd.Kind {
	case proto.KindReboot, proto.KindShutdown:
		return e.power(ctx, cmd.Kind, args.(*proto.PowerArgs))
	case proto.KindLockScreen, proto.KindUnlockScreen:
		return e.lock(ctx, cmd.Kind == proto.KindLockScreen)
	case proto.KindTouchLock, proto.KindTouchUnlock:
		return e.touch(ctx, cmd.Kind == proto.KindTouchLock)
	case proto.KindMessage:
		return e.message(ctx, args.(*proto.MessageArgs))
	case proto.KindScreenshot:
		return e.screenshot(ctx, args.(*proto.ScreenshotArgs))
	case proto.KindSetVolume:
		return e.volume(ctx, args.(*proto.PctArgs).Pct)
	case proto.KindSetBrightness:
		return e.brightness(ctx, args.(*proto.PctArgs).Pct)
	case proto.KindAptInstall, proto.KindAptRemove, proto.KindAptUpgrade:
		return e.apt(ctx, cmd, args)
	case proto.KindRunScript:
		return e.runScript(ctx, args.(*proto.RunScriptArgs))
	case proto.KindCollectLogs:
		return e.collectLogs(ctx, args.(*proto.CollectLogsArgs).SinceHours)
	case proto.KindPushFile:
		return e.pushFile(ctx, args.(*proto.PushFileArgs))
	case proto.KindPlayVideo:
		return e.playVideo(ctx, args.(*proto.PlayVideoArgs))
	case proto.KindPlayVideoURL:
		return e.playVideoURL(ctx, args.(*proto.PlayVideoURLArgs))
	case proto.KindWakeNeighbor:
		out, err := SendWoL(ctx, args.(*proto.WakeNeighborArgs).MACs)
		if err != nil {
			return fail(err.Error(), out, nil)
		}
		return ok(out, nil, nil)
	case proto.KindAgentUpdate:
		return e.agentUpdate(ctx, args.(*proto.AgentUpdateArgs))
	case proto.KindSetPowerSchedule:
		if e.SetPowerSchedule == nil {
			return fail("power schedule not supported", "", nil)
		}
		if err := e.SetPowerSchedule(args.(*proto.SetPowerScheduleArgs).Schedule); err != nil {
			return fail(err.Error(), "", nil)
		}
		return ok("power schedule updated\n", nil, nil)
	}
	return fail("unknown command kind "+cmd.Kind, "", nil)
}

// ---------------------------------------------------------------------------

func (e *Executor) power(ctx context.Context, kind string, a *proto.PowerArgs) Result {
	action := "reboot"
	verb := "yeniden başlatılacak"
	if kind == proto.KindShutdown {
		action, verb = "poweroff", "kapatılacak"
	}
	if a.DelaySec > 0 {
		_ = session.NotifyActive(ctx, "Yönetici işlemi",
			fmt.Sprintf("Tahta %d saniye içinde %s.", a.DelaySec, verb), "critical", 0)
	}
	delay := time.Duration(a.DelaySec) * time.Second
	res := ok(fmt.Sprintf("%s scheduled in %ds\n", action, a.DelaySec), nil, nil)
	res.After = func() {
		// Give the result frame a moment to leave the socket.
		time.Sleep(max(delay, 2*time.Second))
		if e.PowerAction != nil {
			e.PowerAction(action)
		}
	}
	return res
}

// lock locks or unlocks the screen.
//
// `loginctl lock-session` only works when the desktop's locker listens for the logind signal,
// and `loginctl unlock-session` is a no-op on several desktops (the locker stays on top).
// Pardus ETAP runs Cinnamon next to light-locker, so drive the lockers directly and check the
// resulting LockedHint instead of trusting an exit code.
func (e *Executor) lock(ctx context.Context, lock bool) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	var log strings.Builder
	fmt.Fprintf(&log, "session %s (%s, %s)\n", s.ID, s.User, s.Type)

	steps := [][]string{
		{"cinnamon-screensaver-command", "-l"},
		{"light-locker-command", "-l"},
		{"xdg-screensaver", "lock"},
		{"gnome-screensaver-command", "-l"},
		{"xflock4"},
		{"loginctl", "lock-session", s.ID},
	}
	if !lock {
		steps = [][]string{
			{"loginctl", "unlock-session", s.ID},
			{"cinnamon-screensaver-command", "-d"},
			{"gnome-screensaver-command", "-d"},
			{"xdg-screensaver", "reset"},
		}
	}

	ran := false
	knownAny := false
	for _, step := range steps {
		if _, err := osexec.LookPath(step[0]); err != nil {
			fmt.Fprintf(&log, "%s: not installed\n", step[0])
			continue
		}
		out, code, err := Run(ctx, screenCommand(ctx, s, step), nil)
		fmt.Fprintf(&log, "%s: exit=%s err=%v %s\n", strings.Join(step, " "), exitText(code), err, strings.TrimSpace(out))
		if err != nil {
			continue
		}
		ran = true
		locked, known := waitLocked(ctx, s, lock, 2*time.Second)
		knownAny = knownAny || known
		if known && locked == lock {
			return lockResult(log.String(), lock)
		}
	}

	if !lock {
		// Last resort: stop the locker itself. Some lockers ignore both logind and their own
		// deactivate switch; the process going away releases the X grab. The idle timeout arms
		// itself again, so the screen does not stay unprotected.
		for _, name := range []string{
			"cinnamon-screensaver", "light-locker", "xfce4-screensaver", "xscreensaver", "gnome-screensaver",
		} {
			if _, _, err := Run(ctx, osexec.CommandContext(ctx, "pkill", "-u", s.User, "-x", name), nil); err != nil {
				fmt.Fprintf(&log, "pkill %s: %v\n", name, err)
			}
		}
		locked, known := waitLocked(ctx, s, false, 3*time.Second)
		// Wake the monitor too: some setups only blanked the screen.
		_, _, _ = Run(ctx, s.Command(ctx, "xset", "dpms", "force", "on"), nil)
		if !known || !locked {
			return lockResult(log.String(), false)
		}
	}

	// The desktop never reported a lock state to logind: a locker accepted the command, so
	// trust it rather than report a failure the user cannot act on.
	if !knownAny && ran {
		fmt.Fprintf(&log, "lockedHint unavailable; reporting the locker's exit code\n")
		return lockResult(log.String(), lock)
	}
	if lock {
		return fail("could not lock the screen", log.String(), nil)
	}
	return fail("could not unlock the screen", log.String(), nil)
}

func lockResult(log string, locked bool) Result {
	state := "unlocked"
	if locked {
		state = "locked"
	}
	return ok(log, nil, map[string]any{"locked": locked, "state": state})
}

func exitText(code *int) string {
	if code == nil {
		return "?"
	}
	return strconv.Itoa(*code)
}

// screenCommand runs as the logged-in user (DISPLAY, XAUTHORITY) except for the two utilities
// that talk to logind or signal other users' processes, which must run as root.
func screenCommand(ctx context.Context, s *session.Session, argv []string) *osexec.Cmd {
	if argv[0] == "loginctl" || argv[0] == "pkill" {
		return osexec.CommandContext(ctx, argv[0], argv[1:]...)
	}
	return s.Command(ctx, argv[0], argv[1:]...)
}

// lockState reads logind's LockedHint for the session. ok=false means the desktop never
// reported a lock state, so callers must not treat the answer as authoritative.
func lockState(ctx context.Context, s *session.Session) (locked bool, ok bool) {
	c, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out, err := osexec.CommandContext(c, "loginctl", "show-session", s.ID, "-p", "LockedHint", "--value").Output()
	if err != nil {
		return false, false
	}
	v := strings.TrimSpace(string(out))
	if v != "yes" && v != "no" {
		return false, false
	}
	return v == "yes", true
}

// waitLocked polls the lock state until it matches want or the timeout expires.
func waitLocked(ctx context.Context, s *session.Session, want bool, timeout time.Duration) (bool, bool) {
	deadline := time.Now().Add(timeout)
	for {
		locked, known := lockState(ctx, s)
		if known && locked == want {
			return locked, true
		}
		if time.Now().After(deadline) {
			return locked, known
		}
		time.Sleep(150 * time.Millisecond)
	}
}

func (e *Executor) message(ctx context.Context, a *proto.MessageArgs) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	if a.Style == "toast" {
		if err := s.Notify(ctx, a.Title, a.Body, "normal", time.Duration(a.DurationSec)*time.Second); err != nil {
			return fail(err.Error(), "", nil)
		}
		return ok("", nil, nil)
	}
	// Fullscreen: yad (true fullscreen) if present, else a large zenity dialog.
	// The dialog outlives the command: it is started, not awaited.
	var cmd *osexec.Cmd
	dctx := context.WithoutCancel(ctx)
	body := session.EscapeMarkup(a.Body)
	text := fmt.Sprintf("<span font='28'><b>%s</b></span>\n\n<span font='20'>%s</span>", session.EscapeMarkup(a.Title), body)
	timeout := strconv.Itoa(a.DurationSec)
	if _, err := osexec.LookPath("yad"); err == nil {
		cmd = s.Command(dctx, "yad", "--fullscreen", "--on-top", "--center", "--undecorated", "--skip-taskbar",
			"--title", a.Title, "--text", text, "--text-align=center", "--timeout", timeout, "--button=Tamam:0")
	} else {
		cmd = s.Command(dctx, "zenity", "--info", "--no-wrap", "--title", a.Title, "--text", text,
			"--width", "1600", "--height", "900", "--timeout", timeout, "--ok-label", "Tamam")
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return fail("cannot show message: "+err.Error(), "", nil)
	}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()
	select {
	case err := <-exited:
		// Exit within a second: display failed (zenity timeout exit 5 is fine only later).
		if err != nil {
			return fail("message dialog failed: "+err.Error(), stderr.String(), nil)
		}
	case <-time.After(time.Second):
	}
	return ok("", nil, nil)
}

// display is Display() with a short memo. A live preview asks for a frame twice a second and
// `loginctl` (two subprocesses) would otherwise be paid on every capture.
func (e *Executor) display(ctx context.Context) (*session.Session, error) {
	e.sessMu.Lock()
	defer e.sessMu.Unlock()
	if !e.sessAt.IsZero() && time.Since(e.sessAt) < 3*time.Second {
		return e.sess, e.sessErr
	}
	s, err := e.Display(ctx)
	e.sessAt, e.sess, e.sessErr = time.Now(), s, err
	return s, err
}

var pngMagic = []byte("\x89PNG\r\n\x1a\n")
var jpegMagic = []byte("\xff\xd8\xff")

// screenshot captures the board's screen. A plain call returns the full-size PNG (what the
// console's "take now" button stores); `thumb` returns a small JPEG for live previews.
//
// None of the tools show UI on the board: the X11 grabs (ffmpeg, import, scrot) are silent
// and never raise a dialog or flash, so a teacher does not notice a background capture.
func (e *Executor) screenshot(ctx context.Context, a *proto.ScreenshotArgs) Result {
	if a.Thumb != nil {
		// A preview must never pile up: the console gives up after a few seconds, so a stuck
		// grab is not worth the full command timeout.
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
	}
	s, err := e.display(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	dir, err := os.MkdirTemp("", "etap-shot-")
	if err != nil {
		return fail(err.Error(), "", nil)
	}
	defer os.RemoveAll(dir)
	if !s.Greeter && os.Geteuid() == 0 {
		_ = os.Chown(dir, s.UID, s.GID)
	}

	var log strings.Builder
	if a.Thumb != nil {
		if res, ok := e.thumb(ctx, s, dir, a.Thumb, &log); ok {
			return res
		}
		// No downscaling tool: fall through to a full capture. The console throttles the
		// refresh rate for these large frames.
	}

	file := filepath.Join(dir, "shot.png")
	// scrot and import are silent; gnome-screenshot flashes. A live preview must never use
	// it, so only a manual screenshot may fall back to gnome-screenshot.
	tools := [][]string{
		{"scrot", "-o", file},
		{"import", "-window", "root", "png:" + file},
	}
	if a.Thumb == nil {
		tools = append(tools, []string{"gnome-screenshot", "-f", file})
	}
	if s.Type == "wayland" {
		// scrot/import are X11-only and gnome-screenshot flashes the board; grim is silent.
		tools = append([][]string{{"grim", file}}, tools...)
	}
	for _, t := range tools {
		if _, err := osexec.LookPath(t[0]); err != nil {
			continue
		}
		tctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		out, err := s.Command(tctx, t[0], t[1:]...).CombinedOutput()
		cancel()
		if err != nil {
			fmt.Fprintf(&log, "%s: %v %s\n", t[0], err, bytes.TrimSpace(out))
			continue
		}
		b, err := os.ReadFile(file)
		if err != nil || !bytes.HasPrefix(b, pngMagic) {
			fmt.Fprintf(&log, "%s: no PNG produced\n", t[0])
			continue
		}
		return ok("", nil, map[string]any{
			"pngBase64": base64.StdEncoding.EncodeToString(b),
			"mimeType":  "image/png",
		})
	}
	if log.Len() == 0 {
		return fail("no screenshot tool installed (ffmpeg, gnome-screenshot, imagemagick or scrot)", "", nil)
	}
	return fail("screenshot failed", log.String(), nil)
}

// thumb produces a downscaled JPEG through the cheapest available tool.
func (e *Executor) thumb(
	ctx context.Context,
	s *session.Session,
	dir string,
	t *proto.ThumbSpec,
	log *strings.Builder,
) (Result, bool) {
	file := filepath.Join(dir, "thumb.jpg")
	attempts := [][]string{
		// ffmpeg grabs the X display directly: one frame, scaled on the way out.
		{
			"ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
			"-f", "x11grab", "-framerate", "10", "-i", s.Display,
			"-frames:v", "1", "-vf", fmt.Sprintf("scale=%d:-2", t.Width),
			"-q:v", strconv.Itoa(mjpegQuality(t.Quality)), "-y", file,
		},
		// ImageMagick can scale and encode in one step.
		{
			"import", "-window", "root", "-resize", fmt.Sprintf("%dx", t.Width),
			"-quality", strconv.Itoa(t.Quality), "jpg:" + file,
		},
	}
	if s.Type == "wayland" {
		// grim is the only silent Wayland grabber; scale to half size for previews.
		attempts = append([][]string{{
			"grim", "-t", "jpeg", "-q", strconv.Itoa(t.Quality), "-s", "0.5", file,
		}}, attempts...)
	}
	for _, args := range attempts {
		if _, err := osexec.LookPath(args[0]); err != nil {
			continue
		}
		if args[0] == "ffmpeg" && (s.Type != "x11" || s.Display == "") {
			continue // x11grab cannot read a Wayland compositor
		}
		tctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		out, err := s.Command(tctx, args[0], args[1:]...).CombinedOutput()
		cancel()
		if err != nil {
			fmt.Fprintf(log, "%s: %v %s\n", args[0], err, bytes.TrimSpace(out))
			continue
		}
		b, err := os.ReadFile(file)
		if err != nil || !bytes.HasPrefix(b, jpegMagic) {
			fmt.Fprintf(log, "%s: no JPEG produced\n", args[0])
			continue
		}
		return ok("", nil, map[string]any{
			"imageBase64": base64.StdEncoding.EncodeToString(b),
			"mimeType":    "image/jpeg",
		}), true
	}
	return Result{}, false
}

// mjpegQuality maps the 30..90 JPEG quality scale onto ffmpeg's 2..10 qscale.
func mjpegQuality(quality int) int {
	q := 2 + (90-quality)/8
	if q < 2 {
		return 2
	}
	if q > 10 {
		return 10
	}
	return q
}

func (e *Executor) volume(ctx context.Context, pct int) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	p := strconv.Itoa(pct) + "%"
	out, err := s.Output(ctx, "pactl", "set-sink-volume", "@DEFAULT_SINK@", p)
	if err == nil {
		if pct > 0 {
			_, _ = s.Output(ctx, "pactl", "set-sink-mute", "@DEFAULT_SINK@", "0")
		}
		return ok(string(out), proto.Ptr(0), nil)
	}
	log := fmt.Sprintf("pactl: %v %s\n", err, out)
	out2, err := s.Output(ctx, "amixer", "-q", "sset", "Master", p, "unmute")
	if err != nil {
		return fail("could not set volume", log+"amixer: "+err.Error()+" "+string(out2), nil)
	}
	return ok(log+string(out2), proto.Ptr(0), nil)
}

// BacklightDir is overridable in tests.
var BacklightDir = sysinfo.SysRoot + "/class/backlight"

// ScaleBrightness maps 0..100 % onto 0..max (at least 1 when pct > 0).
func ScaleBrightness(pct, maxBrightness int) int {
	v := int(math.Round(float64(maxBrightness) * float64(pct) / 100))
	if pct > 0 && v == 0 {
		v = 1
	}
	return v
}

var xrandrConnected = regexp.MustCompile(`(?m)^(\S+) connected`)

func (e *Executor) brightness(ctx context.Context, pct int) Result {
	devs, _ := filepath.Glob(filepath.Join(BacklightDir, "*"))
	var log strings.Builder
	set := 0
	for _, d := range devs {
		maxB, err := strconv.Atoi(sysinfo.ReadTrim(filepath.Join(d, "max_brightness")))
		if err != nil || maxB <= 0 {
			continue
		}
		v := ScaleBrightness(pct, maxB)
		if err := os.WriteFile(filepath.Join(d, "brightness"), []byte(strconv.Itoa(v)), 0o644); err != nil {
			fmt.Fprintf(&log, "%s: %v\n", filepath.Base(d), err)
			continue
		}
		fmt.Fprintf(&log, "%s: %d/%d\n", filepath.Base(d), v, maxB)
		set++
	}
	if set > 0 {
		return ok(log.String(), nil, map[string]any{"method": "backlight"})
	}
	// Software brightness through xrandr (never fully black).
	s, err := e.Display(ctx)
	if err != nil || s.Type != "x11" {
		return fail("no backlight device and no X11 session", log.String(), nil)
	}
	q, err := s.Output(ctx, "xrandr", "-q")
	if err != nil {
		return fail("xrandr failed", log.String()+string(q), nil)
	}
	f := strconv.FormatFloat(max(float64(pct)/100, 0.1), 'f', 2, 64)
	for _, m := range xrandrConnected.FindAllStringSubmatch(string(q), -1) {
		out, err := s.Output(ctx, "xrandr", "--output", m[1], "--brightness", f)
		if err != nil {
			fmt.Fprintf(&log, "%s: %v %s\n", m[1], err, out)
			continue
		}
		fmt.Fprintf(&log, "%s: brightness %s\n", m[1], f)
		set++
	}
	if set == 0 {
		return fail("could not set brightness", log.String(), nil)
	}
	return ok(log.String(), nil, map[string]any{"method": "xrandr"})
}

func (e *Executor) runScript(ctx context.Context, a *proto.RunScriptArgs) Result {
	if err := sig.Verify(e.SigningKey(), []byte(a.Body), a.SHA256, a.Signature); err != nil {
		return fail("script rejected: "+err.Error(), "", nil)
	}
	if err := os.MkdirAll(e.ScriptDir, 0o700); err != nil {
		return fail(err.Error(), "", nil)
	}
	f, err := os.CreateTemp(e.ScriptDir, "script-*")
	if err != nil {
		return fail(err.Error(), "", nil)
	}
	path := f.Name()
	defer os.Remove(path)
	_, werr := f.WriteString(a.Body)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr == nil {
		werr = os.Chmod(path, 0o700)
	}
	if werr != nil {
		return fail(werr.Error(), "", nil)
	}
	interp, found := e.Interpreters[a.Interpreter]
	if !found {
		return fail("unsupported interpreter "+a.Interpreter, "", nil)
	}
	sctx, cancel := context.WithTimeout(ctx, time.Duration(a.TimeoutSec)*time.Second)
	defer cancel()
	cmd := osexec.CommandContext(sctx, interp, path)
	cmd.Dir = "/"
	cmd.Env = []string{
		"PATH=" + e.ScriptPATH, "HOME=/root", "LANG=C.UTF-8",
		"ETAP_SCRIPT_ID=" + a.ScriptID, "ETAP_SCRIPT_VERSION=" + strconv.Itoa(a.Version),
	}
	out, code, err := Run(sctx, cmd, nil)
	if err != nil {
		return fail(err.Error(), out, code)
	}
	return ok(out, code, nil)
}

func (e *Executor) collectLogs(ctx context.Context, hours int) Result {
	var b strings.Builder
	since := fmt.Sprintf("-%dh", hours)
	sys, _, err := Run(ctx, osexec.CommandContext(ctx, "journalctl", "--since", since, "-p", "warning", "--no-pager", "-q", "-o", "short-iso"), nil)
	if err != nil && sys == "" {
		sys = "journalctl failed: " + err.Error() + "\n"
	}
	agent, _, err := Run(ctx, osexec.CommandContext(ctx, "journalctl", "-u", "etap-agent.service", "-n", "300", "--no-pager", "-q", "-o", "short-iso"), nil)
	if err != nil && agent == "" {
		agent = "journalctl failed: " + err.Error() + "\n"
	}
	const agentShare = 16 << 10
	agent = Truncate(agent, agentShare)
	fmt.Fprintf(&b, "==== system journal, priority warning+, last %dh ====\n", hours)
	header2 := "\n==== etap-agent (last 300 lines) ====\n"
	b.WriteString(Truncate(sys, MaxOutput-agentShare-len(header2)-128))
	b.WriteString(header2)
	b.WriteString(agent)
	return ok(b.String(), proto.Ptr(0), nil)
}

// ---------------------------------------------------------------------------
// Pushed files and videos

const maxDownloadBytes = 95 * 1024 * 1024

// download streams url into dest while hashing it, refusing anything larger than max.
func download(ctx context.Context, rawURL, dest string, max int64) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download: HTTP %d", resp.StatusCode)
	}
	f, err := os.CreateTemp(filepath.Dir(dest), ".etap-download-*")
	if err != nil {
		return "", err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, max+1))
	closeErr := f.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	if n > max {
		return "", fmt.Errorf("download: file exceeds %d bytes", max)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if err := os.Rename(tmp, dest); err != nil {
		return "", err
	}
	return sum, nil
}

// verifyDownload checks the server's sha256 + Ed25519 signature before we trust the bytes.
func (e *Executor) verifyDownload(sum, want, signature string) error {
	if !strings.EqualFold(sum, want) {
		return errors.New("sha256 mismatch")
	}
	if err := sig.VerifyDigest(e.SigningKey(), want, signature); err != nil {
		return fmt.Errorf("signature: %w", err)
	}
	return nil
}

func sessionHome(s *session.Session) string {
	if s.Greeter {
		return "/root"
	}
	if u, err := user.LookupId(strconv.Itoa(s.UID)); err == nil && u.HomeDir != "" {
		return u.HomeDir
	}
	return filepath.Join("/home", s.User)
}

func safeName(name string) string {
	name = strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, "\\", "/")))
	name = strings.ReplaceAll(name, "/", "-")
	name = strings.TrimLeft(name, ".")
	if name == "" {
		name = "dosya"
	}
	if len([]rune(name)) > 180 {
		r := []rune(name)
		name = string(r[:180])
	}
	return name
}

// uniquePath appends " (2)", " (3)" … so a second push does not overwrite the first.
func uniquePath(dir, name string) string {
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	path := filepath.Join(dir, name)
	for i := 2; ; i++ {
		if _, err := os.Stat(path); err != nil {
			return path
		}
		path = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", base, i, ext))
	}
}

func (e *Executor) registerForUser(path string, s *session.Session) {
	if os.Geteuid() != 0 || s.Greeter || s.UID == 0 {
		return
	}
	_ = os.Chown(path, s.UID, s.GID)
	_ = os.Chown(filepath.Dir(path), s.UID, s.GID)
}

// launch starts a GUI program as the session user without waiting for it to exit.
func launch(s *session.Session, name string, args ...string) error {
	cmd := s.Command(context.Background(), name, args...)
	cmd.Stdout = nil
	cmd.Stderr = nil
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// desktopDir picks the XDG desktop (which may be localised) and creates it when missing.
func desktopDir(ctx context.Context, s *session.Session, home string) string {
	if out, err := s.Output(ctx, "xdg-user-dir", "DESKTOP"); err == nil {
		if p := strings.TrimSpace(string(out)); p != "" && p != home {
			_ = os.MkdirAll(p, 0o755)
			return p
		}
	}
	for _, name := range []string{"Desktop", "Masa\u00fcst\u00fc"} {
		p := filepath.Join(home, name)
		if fi, err := os.Stat(p); err == nil && fi.IsDir() {
			return p
		}
	}
	p := filepath.Join(home, "Desktop")
	_ = os.MkdirAll(p, 0o755)
	return p
}

func (e *Executor) pushFile(ctx context.Context, a *proto.PushFileArgs) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	home := sessionHome(s)
	dir := desktopDir(ctx, s, home)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fail("could not create the desktop folder: "+err.Error(), "", nil)
	}
	dest := uniquePath(dir, safeName(a.FileName))
	sum, err := download(ctx, a.URL, dest, maxDownloadBytes)
	if err != nil {
		return fail(err.Error(), "", nil)
	}
	if err := e.verifyDownload(sum, a.SHA256, a.Signature); err != nil {
		_ = os.Remove(dest)
		return fail("file rejected: "+err.Error(), "", nil)
	}
	if st, err := os.Stat(dest); err == nil {
		a.SizeBytes = st.Size()
	}
	e.registerForUser(dest, s)
	if a.Open {
		if err := launch(s, "xdg-open", dest); err != nil {
			return ok(fmt.Sprintf("saved to %s\n", dest), proto.Ptr(0), map[string]any{
				"path": dest, "opened": false, "openError": err.Error(),
			})
		}
	}
	return ok(fmt.Sprintf("saved to %s\n", dest), proto.Ptr(0), map[string]any{
		"path": dest, "opened": a.Open,
	})
}

func (e *Executor) playVideo(ctx context.Context, a *proto.PlayVideoArgs) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	home := sessionHome(s)
	dir := filepath.Join(home, ".cache", "etap-agent", "videos")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fail("could not create the cache folder: "+err.Error(), "", nil)
	}
	dest := uniquePath(dir, safeName(a.FileName))
	sum, err := download(ctx, a.URL, dest, maxDownloadBytes)
	if err != nil {
		return fail(err.Error(), "", nil)
	}
	if err := e.verifyDownload(sum, a.SHA256, a.Signature); err != nil {
		_ = os.Remove(dest)
		return fail("video rejected: "+err.Error(), "", nil)
	}
	e.registerForUser(dest, s)

	vol := strconv.Itoa(a.Volume)
	type player struct {
		name string
		args []string
	}
	candidates := []player{
		{"mpv", []string{"--fs", "--no-terminal", "--really-quiet", "--volume=" + vol, dest}},
		{"vlc", []string{"--fullscreen", "--play-and-exit", "--volume", strconv.Itoa(a.Volume * 256 / 100), dest}},
		{"ffplay", []string{"-fs", "-autoexit", "-loglevel", "error", "-volume", vol, dest}},
		{"xdg-open", []string{dest}},
	}
	if a.Loop {
		// mpv/vlc/ffplay use different flags; xdg-open has no looping concept.
		candidates[0].args = append([]string{"--loop=inf"}, candidates[0].args...)
		candidates[1].args = append([]string{"--loop"}, candidates[1].args...)
		candidates[2].args = append([]string{"-loop", "0"}, candidates[2].args...)
	}
	for _, p := range candidates {
		if _, err := osexec.LookPath(p.name); err != nil {
			continue
		}
		if err := launch(s, p.name, p.args...); err != nil {
			continue
		}
		return ok(fmt.Sprintf("playing %s with %s\n", dest, p.name), proto.Ptr(0), map[string]any{
			"path": dest, "player": p.name,
		})
	}
	return fail("no video player found (mpv, vlc, ffplay or xdg-open)", "", nil)
}

// launchAlive starts a GUI program and reports an error when it exits within two seconds,
// which is what a player does when it cannot decode the URL (wrong protocol, blocked host …).
func launchAlive(s *session.Session, name string, args ...string) error {
	cmd := s.Command(context.Background(), name, args...)
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return err
		}
		return errors.New("player exited immediately")
	case <-time.After(2 * time.Second):
		return nil
	}
}

// looksLikeVideoURL is deliberately conservative: only links that clearly point at a media
// file stream through mpv/vlc/ffplay. Everything else (YouTube, EBA, a page with a player)
// opens in the browser, which is what a teacher expects from a pasted link.
func looksLikeVideoURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch strings.ToLower(path.Ext(u.Path)) {
	case ".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".m3u8", ".mpd", ".ogv", ".ogg", ".ts":
		return true
	}
	return false
}

func (e *Executor) playVideoURL(ctx context.Context, a *proto.PlayVideoURLArgs) Result {
	s, err := e.Session(ctx)
	if err != nil {
		return fail(noSessionMsg, "", nil)
	}
	vol := strconv.Itoa(a.Volume)
	type player struct {
		name string
		args []string
	}
	var players []player
	if looksLikeVideoURL(a.URL) {
		players = []player{
			{"mpv", []string{"--fs", "--no-terminal", "--really-quiet", "--volume=" + vol, a.URL}},
			{"vlc", []string{"--fullscreen", "--play-and-exit", "--volume", strconv.Itoa(a.Volume * 256 / 100), a.URL}},
			{"ffplay", []string{"-fs", "-autoexit", "-loglevel", "error", "-volume", vol, a.URL}},
		}
		if a.Loop {
			players[0].args = append([]string{"--loop=inf"}, players[0].args...)
			players[1].args = append([]string{"--loop"}, players[1].args...)
			players[2].args = append([]string{"-loop", "0"}, players[2].args...)
		}
	}
	for _, p := range players {
		if _, err := osexec.LookPath(p.name); err != nil {
			continue
		}
		if err := launchAlive(s, p.name, p.args...); err != nil {
			continue
		}
		return ok(fmt.Sprintf("playing %s with %s\n", a.URL, p.name), proto.Ptr(0), map[string]any{
			"url": a.URL, "player": p.name,
		})
	}
	// xdg-open hands the link to the default browser/player and usually exits at once, so it
	// cannot be probed with launchAlive.
	if _, err := osexec.LookPath("xdg-open"); err == nil {
		if err := launch(s, "xdg-open", a.URL); err == nil {
			return ok(fmt.Sprintf("opened %s in the browser\n", a.URL), proto.Ptr(0), map[string]any{
				"url": a.URL, "player": "xdg-open",
			})
		}
	}
	return fail("no way to open the link (mpv, vlc, ffplay or xdg-open)", "", nil)
}

func (e *Executor) agentUpdate(ctx context.Context, a *proto.AgentUpdateArgs) Result {
	if e.Updater == nil {
		return fail("self-update not supported", "", nil)
	}
	if err := e.Updater.Install(ctx, a, e.SigningKey()); err != nil {
		if errors.Is(err, sig.ErrDigest) || errors.Is(err, sig.ErrSignature) || errors.Is(err, sig.ErrNoKey) {
			return fail("update rejected: "+err.Error(), "", nil)
		}
		return fail("update failed: "+err.Error(), "", nil)
	}
	res := ok(fmt.Sprintf("installed %s, restarting\n", a.Version), nil, map[string]any{"version": a.Version})
	res.After = func() {
		time.Sleep(time.Second)
		if e.Restart != nil {
			if err := e.Restart(context.Background()); err != nil {
				e.Log.Error("restart after update failed", "err", err)
			}
		}
	}
	return res
}
