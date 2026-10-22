package proto

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
)

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

var hhmm = regexp.MustCompile(`^\d{2}:\d{2}$`)

// scaleRe bounds a framebuffer downscale like "1280x720"; it also keeps the value safe to pass
// as an x11vnc argument.
var scaleRe = regexp.MustCompile(`^\d{1,5}x\d{1,5}$`)

// ScheduleDay is one weekday entry of a power schedule (0 = Sunday).
// On/Off are local "HH:MM" or nil for no action.
type ScheduleDay struct {
	Weekday int     `json:"weekday"`
	On      *string `json:"on"`
	Off     *string `json:"off"`
}

// PowerSchedule is enforced locally by the agent.
type PowerSchedule struct {
	Enabled  bool          `json:"enabled"`
	Timezone string        `json:"timezone"`
	Days     []ScheduleDay `json:"days"`
	// Holidays are ISO dates (YYYY-MM-DD) on which the board stays off.
	Holidays []string `json:"holidays"`
}

func (s *PowerSchedule) normalize() {
	if s == nil {
		return
	}
	if s.Days == nil {
		s.Days = []ScheduleDay{}
	}
	if s.Holidays == nil {
		s.Holidays = []string{}
	}
}

// Validate checks the zod constraints of powerSchedule.
func (s *PowerSchedule) Validate() error {
	if s == nil {
		return nil
	}
	for _, d := range s.Days {
		if d.Weekday < 0 || d.Weekday > 6 {
			return fmt.Errorf("weekday %d out of range", d.Weekday)
		}
		for _, t := range []*string{d.On, d.Off} {
			if t != nil && !hhmm.MatchString(*t) {
				return fmt.Errorf("bad time %q", *t)
			}
		}
	}
	return nil
}

// AgentConfig is pushed by the gateway in welcome and config.update.
type AgentConfig struct {
	HeartbeatSec int `json:"heartbeatSec"`
	TelemetrySec int `json:"telemetrySec"`
	InventorySec int `json:"inventorySec"`
	// SigningPublicKey is the base64 raw Ed25519 key verifying run_script / agent_update.
	SigningPublicKey      string         `json:"signingPublicKey"`
	PowerSchedule         *PowerSchedule `json:"powerSchedule"`
	RemoteConsentRequired bool           `json:"remoteConsentRequired"`
}

func (c *AgentConfig) validate() error {
	if c.HeartbeatSec <= 0 || c.TelemetrySec <= 0 || c.InventorySec <= 0 {
		return errors.New("intervals must be positive")
	}
	return c.PowerSchedule.Validate()
}

func (c *AgentConfig) normalize() { c.PowerSchedule.normalize() }

// ---------------------------------------------------------------------------
// gateway -> agent
// ---------------------------------------------------------------------------

type Challenge struct {
	Nonce string `json:"nonce"`
}

type Welcome struct {
	ServerTime int64       `json:"serverTime"`
	Config     AgentConfig `json:"config"`
}

func (w *Welcome) validate() error { return w.Config.validate() }
func (w *Welcome) normalize()      { w.Config.normalize() }

type Cmd struct {
	CommandID string          `json:"commandId"`
	Kind      string          `json:"kind"`
	Args      json.RawMessage `json:"args"`
	// Deadline is epoch ms after which the command must be rejected.
	Deadline int64 `json:"deadline"`
}

func (c *Cmd) validate() error {
	if !slices.Contains(CommandKinds, c.Kind) {
		return fmt.Errorf("unknown command kind %q", c.Kind)
	}
	if len(c.Args) == 0 || c.Args[0] != '{' {
		return errors.New("args must be an object")
	}
	return nil
}

type CmdCancel struct {
	CommandID string `json:"commandId"`
}

type ConfigUpdate struct {
	Config AgentConfig `json:"config"`
}

func (c *ConfigUpdate) validate() error { return c.Config.validate() }
func (c *ConfigUpdate) normalize()      { c.Config.normalize() }

// Tunnel kinds.
const (
	TunnelVNC = "vnc" // remote desktop, RFB bytes
	TunnelPTY = "pty" // root shell, see PTYInput/PTYResize
)

// MaxPTYSize bounds terminal columns and rows.
const MaxPTYSize = 1000

type TunnelOpen struct {
	SessionID string `json:"sessionId"`
	Kind      string `json:"kind"`
	ViewOnly  bool   `json:"viewOnly"`
	// Initial terminal size, pty only.
	Cols int `json:"cols,omitempty" proto:"optional"`
	Rows int `json:"rows,omitempty" proto:"optional"`
	// Optional framebuffer downscale, vnc only, e.g. "1280x720"; empty = native.
	Scale string `json:"scale,omitempty" proto:"optional"`
	// Optional framebuffer colour depth, vnc only (8, 16, 24, 32); 0 = the board's default.
	Depth int `json:"depth,omitempty" proto:"optional"`
}

func (t *TunnelOpen) validate() error {
	if !IsUUID(t.SessionID) {
		return errors.New("sessionId is not a uuid")
	}
	if t.Kind != TunnelVNC && t.Kind != TunnelPTY {
		return fmt.Errorf("unsupported tunnel kind %q", t.Kind)
	}
	if t.Cols < 0 || t.Cols > MaxPTYSize || t.Rows < 0 || t.Rows > MaxPTYSize {
		return errors.New("terminal size out of range")
	}
	if t.Scale != "" && !scaleRe.MatchString(t.Scale) {
		return fmt.Errorf("bad scale %q", t.Scale)
	}
	if t.Depth != 0 && t.Depth != 8 && t.Depth != 16 && t.Depth != 24 && t.Depth != 32 {
		return fmt.Errorf("bad depth %d", t.Depth)
	}
	return nil
}

type TunnelClose struct {
	SessionID string `json:"sessionId"`
	Reason    string `json:"reason"`
}

func (t *TunnelClose) validate() error {
	if !IsUUID(t.SessionID) {
		return errors.New("sessionId is not a uuid")
	}
	return nil
}

type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// ---------------------------------------------------------------------------
// agent -> gateway
// ---------------------------------------------------------------------------

type Auth struct {
	DeviceID  string `json:"deviceId"`
	Signature string `json:"signature"`
}

type Hello struct {
	AgentVersion  string   `json:"agentVersion"`
	Hostname      string   `json:"hostname"`
	OSPrettyName  string   `json:"osPrettyName"`
	EtapVersion   *string  `json:"etapVersion"`
	Kernel        string   `json:"kernel"`
	DisplayServer string   `json:"displayServer"` // x11 | wayland | none
	Capabilities  []string `json:"capabilities"`
	BootTime      int64    `json:"bootTime"` // epoch ms
}

func (h *Hello) normalize() {
	if h.Capabilities == nil {
		h.Capabilities = []string{}
	}
}

func (h *Hello) validate() error {
	switch h.DisplayServer {
	case "x11", "wayland", "none":
		return nil
	}
	return fmt.Errorf("bad displayServer %q", h.DisplayServer)
}

type Heartbeat struct {
	UptimeSec float64 `json:"uptimeSec"`
}

type NetIface struct {
	Iface string  `json:"iface"`
	IP    *string `json:"ip"`
	MAC   string  `json:"mac"`
}

type Telemetry struct {
	CPUPct      float64  `json:"cpuPct"`
	Load1       float64  `json:"load1"`
	MemUsedMb   float64  `json:"memUsedMb"`
	MemTotalMb  float64  `json:"memTotalMb"`
	DiskUsedGb  float64  `json:"diskUsedGb"`
	DiskTotalGb float64  `json:"diskTotalGb"`
	TempC       *float64 `json:"tempC"`
	UptimeSec   float64  `json:"uptimeSec"`
	ActiveUser  *string  `json:"activeUser"`
	ScreenOn    *bool    `json:"screenOn"`
	VolumePct   *float64 `json:"volumePct"`
	// DisplayServer re-reports hello's value so a login after connect is seen. Optional:
	// older agents omit it (zod marks it .optional()), so strict decode must accept its absence.
	DisplayServer *string    `json:"displayServer,omitempty" proto:"optional"` // x11 | wayland | none
	Net           []NetIface `json:"net"`
}

func (t *Telemetry) normalize() {
	if t.Net == nil {
		t.Net = []NetIface{}
	}
}

type Hardware struct {
	Vendor      string  `json:"vendor"`
	Model       string  `json:"model"`
	Serial      string  `json:"serial"`
	CPUModel    string  `json:"cpuModel"`
	CPUCores    int     `json:"cpuCores"`
	MemTotalMb  float64 `json:"memTotalMb"`
	DiskTotalGb float64 `json:"diskTotalGb"`
	Resolution  *string `json:"resolution"`
}

type Package struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// Packages is either a full list (Full=true) or a diff.
type Packages struct {
	Full      bool      `json:"full"`
	Installed []Package `json:"installed"`
	Removed   []string  `json:"removed"`
}

type Upgradable struct {
	Name      string `json:"name"`
	Current   string `json:"current"`
	Candidate string `json:"candidate"`
}

// EtaRegistration is the board's entry in MEB's ETA Kayıt registry. Fields
// other than Registered, MAC and CheckedAt are empty when not registered.
type EtaRegistration struct {
	Registered bool   `json:"registered"`
	SchoolCode string `json:"schoolCode"` // MEB kurum kodu
	SchoolName string `json:"schoolName"`
	CityName   string `json:"cityName"`
	TownName   string `json:"townName"`
	UnitName   string `json:"unitName"` // classroom, free text
	BoardID    string `json:"boardId"`
	MAC        string `json:"mac"`       // registry key
	CheckedAt  int64  `json:"checkedAt"` // epoch ms
}

type Inventory struct {
	Hardware   Hardware     `json:"hardware"`
	Packages   Packages     `json:"packages"`
	Upgradable []Upgradable `json:"upgradable"`
	// EtaRegistration is omitted when ETA Kayıt is absent or the registry
	// could not be reached; the server keeps its last known value.
	EtaRegistration *EtaRegistration `json:"etaRegistration,omitempty" proto:"optional"`
}

func (i *Inventory) normalize() {
	if i.Packages.Installed == nil {
		i.Packages.Installed = []Package{}
	}
	if i.Packages.Removed == nil {
		i.Packages.Removed = []string{}
	}
	if i.Upgradable == nil {
		i.Upgradable = []Upgradable{}
	}
}

type CmdAck struct {
	CommandID string `json:"commandId"`
}

type CmdProgress struct {
	CommandID string  `json:"commandId"`
	Pct       float64 `json:"pct"`
	Message   string  `json:"message"`
}

func (c *CmdProgress) validate() error {
	if c.Pct < 0 || c.Pct > 100 {
		return errors.New("pct out of range")
	}
	return nil
}

type CmdResult struct {
	CommandID string `json:"commandId"`
	OK        bool   `json:"ok"`
	ExitCode  *int   `json:"exitCode"`
	// Output is combined stdout/stderr, truncated to 64 KiB.
	Output string         `json:"output"`
	Error  *string        `json:"error"`
	Data   map[string]any `json:"data"`
}

// Event kinds.
const (
	EventBoot       = "boot"
	EventShutdown   = "shutdown"
	EventLogin      = "login"
	EventLogout     = "logout"
	EventUSBInsert  = "usb_insert"
	EventUSBRemove  = "usb_remove"
	EventAgentError = "agent_error"
)

type Event struct {
	Kind    string         `json:"kind"`
	Message string         `json:"message"`
	Data    map[string]any `json:"data"`
}

func (e *Event) validate() error {
	switch e.Kind {
	case EventBoot, EventShutdown, EventLogin, EventLogout, EventUSBInsert, EventUSBRemove, EventAgentError:
		return nil
	}
	return fmt.Errorf("bad event kind %q", e.Kind)
}

type TunnelReady struct {
	SessionID string  `json:"sessionId"`
	OK        bool    `json:"ok"`
	Error     *string `json:"error"`
}

// ---------------------------------------------------------------------------
// Enrollment (HTTP POST /api/enroll on the web app)
// ---------------------------------------------------------------------------

type EnrollRequest struct {
	Token        string   `json:"token"`
	PublicKey    string   `json:"publicKey"`
	Hostname     string   `json:"hostname"`
	Serial       string   `json:"serial"`
	MACs         []string `json:"macs"`
	AgentVersion string   `json:"agentVersion"`
}

type EnrollResponse struct {
	DeviceID         string `json:"deviceId"`
	GatewayURL       string `json:"gatewayUrl"`
	SigningPublicKey string `json:"signingPublicKey"`
}

// Ptr returns a pointer to v; handy for nullable fields.
func Ptr[T any](v T) *T { return &v }
