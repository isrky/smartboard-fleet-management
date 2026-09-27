// Command etap-agent is the on-board fleet management agent for Pardus ETAP
// smartboards. It runs as a root systemd service.
//
//	etap-agent run                              # service entry point
//	etap-agent enroll --server URL --token T    # one-time enrollment
//	etap-agent status                           # show enrollment / connection
//	etap-agent version
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/smartboard-fleet/agent/internal/agent"
	"github.com/smartboard-fleet/agent/internal/conn"
	"github.com/smartboard-fleet/agent/internal/enroll"
	"github.com/smartboard-fleet/agent/internal/schedule"
	"github.com/smartboard-fleet/agent/internal/state"
	"github.com/smartboard-fleet/agent/internal/version"
)

func usage() {
	fmt.Fprintf(os.Stderr, `etap-agent %s — ETAP smartboard fleet agent

Usage:
  etap-agent run     [--config PATH]
  etap-agent enroll  --server URL --token TOKEN [--force] [--config PATH]
  etap-agent status  [--config PATH]
  etap-agent version
`, version.Version)
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "run":
		err = cmdRun(os.Args[2:])
	case "enroll":
		err = cmdEnroll(os.Args[2:])
	case "status":
		err = cmdStatus(os.Args[2:])
	case "version", "--version", "-v":
		fmt.Println(version.Version)
	case "help", "--help", "-h":
		usage()
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func loadConfig(fs *flag.FlagSet, args []string) (agent.FileConfig, error) {
	path := fs.String("config", agent.DefaultConfigPath, "config file")
	if err := fs.Parse(args); err != nil {
		return agent.FileConfig{}, err
	}
	return agent.LoadConfig(*path)
}

func cmdRun(args []string) error {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	cfg, err := loadConfig(fs, args)
	if err != nil {
		return err
	}
	log := slog.New(slog.NewJSONHandler(os.Stderr, &slog.HandlerOptions{Level: cfg.Level()}))
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	store, err := state.Open(cfg.StateDir)
	if err != nil {
		return err
	}
	log.Info("etap-agent starting", "version", version.Version, "stateDir", cfg.StateDir)
	a := agent.New(cfg, log, store, agent.Hooks{})
	if err := a.WaitForEnrollment(ctx); err != nil {
		if errors.Is(err, context.Canceled) {
			return nil
		}
		return err
	}
	err = a.Run(ctx)
	log.Info("etap-agent stopped")
	return err
}

func cmdEnroll(args []string) error {
	fs := flag.NewFlagSet("enroll", flag.ExitOnError)
	server := fs.String("server", "", "web app URL, e.g. https://filo.example.org")
	token := fs.String("token", "", "enrollment token from the web app")
	force := fs.Bool("force", false, "re-enroll even if already enrolled")
	cfg, err := loadConfig(fs, args)
	if err != nil {
		return err
	}
	if *server == "" {
		*server = cfg.ServerURL
	}
	if *server == "" || *token == "" {
		return errors.New("--server and --token are required")
	}
	store, err := state.Open(cfg.StateDir)
	if err != nil {
		return fmt.Errorf("%w (run as root?)", err)
	}
	if st := store.Get(); st.Enrolled() && !*force {
		return fmt.Errorf("already enrolled as %s; use --force to re-enroll", st.DeviceID)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	res, err := enroll.Enroll(ctx, nil, *server, *token, agent.LocalDevice())
	if err != nil {
		return err
	}
	if err := enroll.Save(store, res); err != nil {
		return err
	}
	fmt.Printf("Kayıt başarılı / enrolled: deviceId=%s gateway=%s\n", res.Response.DeviceID, res.Response.GatewayURL)
	// Pick up the new identity immediately if the service is running.
	_ = exec.Command("systemctl", "try-restart", "etap-agent.service").Run()
	return nil
}

func cmdStatus(args []string) error {
	fs := flag.NewFlagSet("status", flag.ExitOnError)
	cfg, err := loadConfig(fs, args)
	if err != nil {
		return err
	}
	store, err := state.Open(cfg.StateDir)
	if err != nil {
		return err
	}
	st := store.Get()
	fmt.Printf("version:     %s\n", version.Version)
	fmt.Printf("state dir:   %s\n", cfg.StateDir)
	if !st.Enrolled() {
		fmt.Println("enrolled:    no  (etap-agent enroll --server URL --token T)")
		return nil
	}
	fmt.Printf("enrolled:    yes\ndevice id:   %s\ngateway:     %s\n", st.DeviceID, st.GatewayURL)
	if ob, err := conn.OpenOutbox(filepath.Join(cfg.StateDir, "outbox.jsonl"), conn.DefaultOutboxSize); err == nil {
		fmt.Printf("outbox:      %d queued frame(s)\n", ob.Len())
	}
	if b, err := os.ReadFile(filepath.Join(cfg.StateDir, "status.json")); err == nil {
		var s agent.Status
		if json.Unmarshal(b, &s) == nil {
			fmt.Printf("connected:   %v (updated %s, pid %d)\n", s.Connected, s.UpdatedAt, s.PID)
			if s.LastError != "" {
				fmt.Printf("last error:  %s\n", s.LastError)
			}
		}
	}
	if out, err := exec.Command("systemctl", "is-active", "etap-agent.service").Output(); err == nil || len(out) > 0 {
		fmt.Printf("service:     %s", out)
	}
	if st.Config != nil && st.Config.PowerSchedule != nil && st.Config.PowerSchedule.Enabled {
		now := time.Now()
		if off, ok := schedule.NextOff(now, st.Config.PowerSchedule); ok {
			fmt.Printf("next off:    %s\n", off.Format(time.RFC3339))
		}
		if on, ok := schedule.NextOn(now, st.Config.PowerSchedule); ok {
			fmt.Printf("next on:     %s\n", on.Format(time.RFC3339))
		}
	}
	return nil
}
