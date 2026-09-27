// Package version holds the agent version, set at build time via
// -ldflags "-X github.com/smartboard-fleet/agent/internal/version.Version=1.2.3".
package version

// Version is the agent version reported in hello and enrollment.
var Version = "0.0.0-dev"
