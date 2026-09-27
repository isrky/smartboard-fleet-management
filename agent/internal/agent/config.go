package agent

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/smartboard-fleet/agent/internal/state"
)

// DefaultConfigPath is the packaged config file (a dpkg conffile).
const DefaultConfigPath = "/etc/etap-agent/config.yaml"

// FileConfig is the local, admin-editable configuration. Everything the
// server controls (intervals, schedule, signing key) comes via welcome /
// config.update instead and lives in state.json.
type FileConfig struct {
	// ServerURL is the web app base URL used for enrollment.
	ServerURL string `yaml:"serverUrl"`
	// EnrollToken, if set, makes `run` enroll automatically on first start.
	EnrollToken string `yaml:"enrollToken"`
	// GatewayURL overrides the gateway URL returned by enrollment.
	GatewayURL string `yaml:"gatewayUrl"`
	StateDir   string `yaml:"stateDir"`
	LogLevel   string `yaml:"logLevel"`
}

// LoadConfig reads the YAML config; a missing file yields defaults.
func LoadConfig(path string) (FileConfig, error) {
	c := FileConfig{StateDir: state.DefaultDir, LogLevel: "info"}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	if err := yaml.Unmarshal(b, &c); err != nil {
		return c, fmt.Errorf("%s: %w", path, err)
	}
	if c.StateDir == "" {
		c.StateDir = state.DefaultDir
	}
	return c, nil
}

// Level maps the configured log level.
func (c FileConfig) Level() slog.Level {
	switch strings.ToLower(c.LogLevel) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	}
	return slog.LevelInfo
}
