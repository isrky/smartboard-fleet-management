package proto

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// Command kinds (closed catalog).
const (
	KindReboot           = "reboot"
	KindShutdown         = "shutdown"
	KindLockScreen       = "lock_screen"
	KindUnlockScreen     = "unlock_screen"
	KindTouchLock        = "touch_lock"
	KindTouchUnlock      = "touch_unlock"
	KindMessage          = "message"
	KindScreenshot       = "screenshot"
	KindSetVolume        = "set_volume"
	KindSetBrightness    = "set_brightness"
	KindAptInstall       = "apt_install"
	KindAptRemove        = "apt_remove"
	KindAptUpgrade       = "apt_upgrade"
	KindRunScript        = "run_script"
	KindCollectLogs      = "collect_logs"
	KindPushFile         = "push_file"
	KindPlayVideo        = "play_video"
	KindPlayVideoURL     = "play_video_url"
	KindWakeNeighbor     = "wake_neighbor"
	KindAgentUpdate      = "agent_update"
	KindSetPowerSchedule = "set_power_schedule"
)

// CommandKinds lists the catalog in the same order as the TS source.
var CommandKinds = []string{
	KindReboot, KindShutdown, KindLockScreen, KindUnlockScreen, KindTouchLock, KindTouchUnlock,
	KindMessage, KindScreenshot,
	KindSetVolume, KindSetBrightness, KindAptInstall, KindAptRemove, KindAptUpgrade,
	KindRunScript, KindCollectLogs, KindPushFile, KindPlayVideo, KindPlayVideoURL, KindWakeNeighbor,
	KindAgentUpdate, KindSetPowerSchedule,
}

// PackageNameRe is the allowed Debian package name pattern.
var PackageNameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9+.-]*$`)

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Fields tagged `proto:"optional"` have a zod default; ParseArgs applies it.

type PowerArgs struct {
	DelaySec int `json:"delaySec" proto:"optional"`
}

func (a *PowerArgs) validate() error {
	if a.DelaySec < 0 {
		return errors.New("delaySec must be >= 0")
	}
	return nil
}

type EmptyArgs struct{}

// ThumbSpec asks for a downscaled JPEG instead of the full-size PNG.
type ThumbSpec struct {
	Width   int `json:"width" proto:"optional"`
	Quality int `json:"quality" proto:"optional"`
}

// ScreenshotArgs is empty for a plain screenshot; Thumb turns it into a small JPEG.
type ScreenshotArgs struct {
	Thumb *ThumbSpec `json:"thumb" proto:"optional"`
}

func (a *ScreenshotArgs) validate() error {
	if a.Thumb == nil {
		return nil
	}
	if a.Thumb.Width == 0 {
		a.Thumb.Width = 640
	}
	if a.Thumb.Quality == 0 {
		a.Thumb.Quality = 60
	}
	if a.Thumb.Width < 160 || a.Thumb.Width > 1920 {
		return errors.New("thumb.width out of range")
	}
	if a.Thumb.Quality < 30 || a.Thumb.Quality > 90 {
		return errors.New("thumb.quality out of range")
	}
	return nil
}

type MessageArgs struct {
	Title       string `json:"title"`
	Body        string `json:"body"`
	Style       string `json:"style"` // toast | fullscreen
	DurationSec int    `json:"durationSec"`
}

func (a *MessageArgs) validate() error {
	if len([]rune(a.Title)) > 120 || len([]rune(a.Body)) > 2000 {
		return errors.New("title/body too long")
	}
	if a.Style != "toast" && a.Style != "fullscreen" {
		return fmt.Errorf("bad style %q", a.Style)
	}
	if a.DurationSec < 1 || a.DurationSec > 3600 {
		return errors.New("durationSec out of range")
	}
	return nil
}

type PctArgs struct {
	Pct int `json:"pct"`
}

func (a *PctArgs) validate() error {
	if a.Pct < 0 || a.Pct > 100 {
		return errors.New("pct out of range")
	}
	return nil
}

type PackagesArgs struct {
	Packages []string `json:"packages"`
}

func (a *PackagesArgs) validate() error {
	if len(a.Packages) == 0 {
		return errors.New("packages must not be empty")
	}
	return validatePackages(a.Packages)
}

type AptUpgradeArgs struct {
	// Empty = full upgrade.
	Packages []string `json:"packages" proto:"optional"`
}

func (a *AptUpgradeArgs) validate() error {
	// The TS schema does not constrain names here; the agent does anyway
	// because they end up on an apt-get command line.
	return validatePackages(a.Packages)
}

func validatePackages(pkgs []string) error {
	for _, p := range pkgs {
		if !PackageNameRe.MatchString(p) {
			return fmt.Errorf("invalid package name %q", p)
		}
	}
	return nil
}

type RunScriptArgs struct {
	ScriptID    string `json:"scriptId"`
	Version     int    `json:"version"`
	Interpreter string `json:"interpreter"` // bash | python3
	Body        string `json:"body"`
	SHA256      string `json:"sha256"`
	Signature   string `json:"signature"`
	TimeoutSec  int    `json:"timeoutSec" proto:"optional"`
}

func (a *RunScriptArgs) validate() error {
	if a.Interpreter != "bash" && a.Interpreter != "python3" {
		return fmt.Errorf("bad interpreter %q", a.Interpreter)
	}
	if !hex64.MatchString(a.SHA256) {
		return errors.New("sha256 must be 64 lowercase hex chars")
	}
	if a.TimeoutSec == 0 {
		a.TimeoutSec = 300
	}
	if a.TimeoutSec < 1 || a.TimeoutSec > 3600 {
		return errors.New("timeoutSec out of range")
	}
	return nil
}

type CollectLogsArgs struct {
	SinceHours int `json:"sinceHours" proto:"optional"`
}

func (a *CollectLogsArgs) validate() error {
	if a.SinceHours == 0 {
		a.SinceHours = 24
	}
	if a.SinceHours < 1 || a.SinceHours > 168 {
		return errors.New("sinceHours out of range")
	}
	return nil
}

type WakeNeighborArgs struct {
	MACs []string `json:"macs"`
}

func (a *WakeNeighborArgs) validate() error {
	if len(a.MACs) == 0 {
		return errors.New("macs must not be empty")
	}
	return nil
}

// PushFileArgs saves a server-hosted file on the board's desktop.
type PushFileArgs struct {
	URL       string `json:"url"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
	FileName  string `json:"fileName"`
	SizeBytes int64  `json:"sizeBytes"`
	Open      bool   `json:"open" proto:"optional"`
}

func (a *PushFileArgs) validate() error {
	return validateDownload(a.URL, a.SHA256, a.Signature, a.FileName, a.SizeBytes)
}

// PlayVideoArgs downloads a server-hosted video and plays it full screen.
type PlayVideoArgs struct {
	URL       string `json:"url"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
	FileName  string `json:"fileName"`
	SizeBytes int64  `json:"sizeBytes"`
	Loop      bool   `json:"loop" proto:"optional"`
	Volume    int    `json:"volume" proto:"optional"`
}

func (a *PlayVideoArgs) validate() error {
	if a.Volume < 0 || a.Volume > 100 {
		return errors.New("volume out of range")
	}
	return validateDownload(a.URL, a.SHA256, a.Signature, a.FileName, a.SizeBytes)
}

const maxPushBytes = 95 * 1024 * 1024

func validateDownload(rawURL, digest, signature, name string, size int64) error {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return errors.New("url is invalid")
	}
	if !hex64.MatchString(digest) {
		return errors.New("sha256 must be 64 lowercase hex chars")
	}
	if strings.TrimSpace(signature) == "" {
		return errors.New("signature must not be empty")
	}
	if strings.TrimSpace(name) == "" || len([]rune(name)) > 180 {
		return errors.New("fileName is invalid")
	}
	if size < 1 || size > maxPushBytes {
		return errors.New("sizeBytes out of range")
	}
	return nil
}

type PlayVideoURLArgs struct {
	URL    string `json:"url"`
	Loop   bool   `json:"loop" proto:"optional"`
	Volume int    `json:"volume" proto:"optional"`
}

func (a *PlayVideoURLArgs) validate() error {
	u, err := url.Parse(a.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("url must be http(s)")
	}
	if a.Volume < 0 || a.Volume > 100 {
		return errors.New("volume out of range")
	}
	return nil
}

type AgentUpdateArgs struct {
	Version   string `json:"version"`
	URL       string `json:"url"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
}

func (a *AgentUpdateArgs) validate() error {
	u, err := url.Parse(a.URL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return errors.New("url is invalid")
	}
	if !hex64.MatchString(a.SHA256) {
		return errors.New("sha256 must be 64 lowercase hex chars")
	}
	return nil
}

type SetPowerScheduleArgs struct {
	Schedule *PowerSchedule `json:"schedule"`
}

func (a *SetPowerScheduleArgs) validate() error { return a.Schedule.Validate() }

// NewArgs returns a pointer to the zero args struct for a command kind.
func NewArgs(kind string) (any, bool) {
	switch kind {
	case KindReboot, KindShutdown:
		return &PowerArgs{}, true
	case KindLockScreen, KindUnlockScreen, KindTouchLock, KindTouchUnlock:
		return &EmptyArgs{}, true
	case KindScreenshot:
		return &ScreenshotArgs{}, true
	case KindMessage:
		return &MessageArgs{}, true
	case KindSetVolume, KindSetBrightness:
		return &PctArgs{}, true
	case KindAptInstall, KindAptRemove:
		return &PackagesArgs{}, true
	case KindAptUpgrade:
		return &AptUpgradeArgs{}, true
	case KindRunScript:
		return &RunScriptArgs{}, true
	case KindCollectLogs:
		return &CollectLogsArgs{}, true
	case KindPushFile:
		return &PushFileArgs{}, true
	case KindPlayVideo:
		return &PlayVideoArgs{}, true
	case KindPlayVideoURL:
		return &PlayVideoURLArgs{}, true
	case KindWakeNeighbor:
		return &WakeNeighborArgs{}, true
	case KindAgentUpdate:
		return &AgentUpdateArgs{}, true
	case KindSetPowerSchedule:
		return &SetPowerScheduleArgs{}, true
	}
	return nil, false
}

// ParseArgs decodes and validates the args object of a cmd, applying defaults.
// The result is a pointer to the kind's args struct.
func ParseArgs(kind string, raw json.RawMessage) (any, error) {
	a, ok := NewArgs(kind)
	if !ok {
		return nil, fmt.Errorf("unknown command kind %q", kind)
	}
	if len(raw) == 0 {
		raw = json.RawMessage("{}")
	}
	if err := checkRequired(raw, a); err != nil {
		return nil, fmt.Errorf("invalid %s args: %w", kind, err)
	}
	if err := json.Unmarshal(raw, a); err != nil {
		return nil, fmt.Errorf("invalid %s args: %w", kind, err)
	}
	if v, ok := a.(validator); ok {
		if err := v.validate(); err != nil {
			return nil, fmt.Errorf("invalid %s args: %w", kind, err)
		}
	}
	return a, nil
}
