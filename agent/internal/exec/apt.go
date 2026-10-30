package exec

import (
	"bufio"
	"context"
	"fmt"
	"os"
	osexec "os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
)

// AptStatus is one parsed line from apt's APT::Status-Fd stream.
type AptStatus struct {
	Phase   string // dlstatus | pmstatus
	Package string
	Pct     float64
	Message string
}

// ParseAptStatus parses "pmstatus:firefox-esr:50.0000:Unpacking firefox-esr".
func ParseAptStatus(line string) (AptStatus, bool) {
	parts := strings.SplitN(line, ":", 4)
	if len(parts) != 4 || (parts[0] != "pmstatus" && parts[0] != "dlstatus") {
		return AptStatus{}, false
	}
	pct, err := strconv.ParseFloat(parts[2], 64)
	if err != nil {
		return AptStatus{}, false
	}
	return AptStatus{Phase: parts[0], Package: parts[1], Pct: min(max(pct, 0), 100), Message: parts[3]}, true
}

// aptSpan maps an apt phase's 0..100 onto part of the overall progress.
type aptSpan struct{ lo, hi float64 }

func (s aptSpan) at(p float64) float64 { return s.lo + (s.hi-s.lo)*p/100 }

// progressThrottle drops progress updates that are too frequent.
type progressThrottle struct {
	mu      sync.Mutex
	last    time.Time
	lastPct float64
	emit    func(pct float64, msg string)
}

func (t *progressThrottle) report(pct float64, msg string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	pct = float64(int(pct*10)) / 10
	if pct < t.lastPct {
		pct = t.lastPct // never go backwards
	}
	now := time.Now()
	if now.Sub(t.last) < 500*time.Millisecond || (pct-t.lastPct < 1 && now.Sub(t.last) < 3*time.Second) {
		return
	}
	t.last, t.lastPct = now, pct
	t.emit(pct, msg)
}

func aptEnv() []string {
	return []string{
		"PATH=" + session.PathEnv,
		"DEBIAN_FRONTEND=noninteractive",
		"NEEDRESTART_MODE=a",
		"APT_LISTCHANGES_FRONTEND=none",
		"LC_ALL=C.UTF-8",
		"HOME=/root",
	}
}

var aptBaseArgs = []string{
	"-y", "-q",
	"-o", "Dpkg::Options::=--force-confold",
	"-o", "Dpkg::Options::=--force-confdef",
	"-o", "DPkg::Lock::Timeout=600",
	"-o", "APT::Status-Fd=3",
}

// runApt executes apt-get (no shell) and translates Status-Fd lines into
// progress within dl/pm spans.
func runApt(ctx context.Context, sub []string, dl, pm aptSpan, prog *progressThrottle) (string, *int, error) {
	r, w, err := os.Pipe()
	if err != nil {
		return "", nil, err
	}
	args := append(append([]string{}, aptBaseArgs...), sub...)
	cmd := osexec.CommandContext(ctx, "apt-get", args...)
	cmd.Env = aptEnv()
	cmd.ExtraFiles = []*os.File{w} // fd 3
	statusDone := make(chan struct{})
	go func() {
		defer close(statusDone)
		sc := bufio.NewScanner(r)
		for sc.Scan() {
			st, ok := ParseAptStatus(sc.Text())
			if !ok || prog == nil {
				continue
			}
			span := pm
			if st.Phase == "dlstatus" {
				span = dl
			}
			prog.report(span.at(st.Pct), st.Message)
		}
	}()
	out, code, err := RunWith(ctx, cmd, RunOptions{AfterStart: func() { w.Close() }})
	w.Close() // idempotent; covers a failed Start
	<-statusDone
	r.Close()
	return out, code, err
}

func (e *Executor) apt(ctx context.Context, cmd *proto.Cmd, args any) Result {
	e.aptMu.Lock()
	defer e.aptMu.Unlock()
	defer func() {
		if e.AfterApt != nil {
			go e.AfterApt()
		}
	}()

	prog := &progressThrottle{emit: func(pct float64, msg string) {
		if e.Progress != nil {
			e.Progress(cmd.CommandID, pct, msg)
		}
	}}
	var sub []string
	var out strings.Builder
	switch a := args.(type) {
	case *proto.PackagesArgs:
		if err := validateAll(a.Packages); err != nil {
			return fail(err.Error(), "", nil)
		}
		verb := "install"
		if cmd.Kind == proto.KindAptRemove {
			verb = "remove"
		}
		sub = append([]string{verb}, a.Packages...)
		prog.report(0, "apt-get "+verb)
		o, code, err := runApt(ctx, sub, aptSpan{0, 40}, aptSpan{40, 100}, prog)
		return aptResult(o, code, err)
	case *proto.AptUpgradeArgs:
		if err := validateAll(a.Packages); err != nil {
			return fail(err.Error(), "", nil)
		}
		prog.report(0, "apt-get update")
		o, code, err := runApt(ctx, []string{"update"}, aptSpan{0, 10}, aptSpan{0, 10}, prog)
		out.WriteString(o)
		if err != nil {
			return aptResult(out.String(), code, fmt.Errorf("apt-get update: %w", err))
		}
		if len(a.Packages) == 0 {
			// `apt-get upgrade` keeps packages that need a dependency change ("kept back"),
			// which is common on Pardus/ETAP boards (e.g. the greeter). A full update must be
			// allowed to install/remove dependencies, so use dist-upgrade for the whole board.
			sub = []string{"dist-upgrade"}
		} else {
			sub = append([]string{"install", "--only-upgrade"}, a.Packages...)
		}
		o, code, err = runApt(ctx, sub, aptSpan{10, 40}, aptSpan{40, 100}, prog)
		out.WriteString(o)
		return aptResult(Truncate(out.String(), MaxOutput), code, err)
	}
	return fail("bad args", "", nil)
}

func validateAll(pkgs []string) error {
	for _, p := range pkgs {
		if !proto.PackageNameRe.MatchString(p) {
			return fmt.Errorf("invalid package name %q", p)
		}
	}
	return nil
}

func aptResult(out string, code *int, err error) Result {
	if err != nil {
		return fail(err.Error(), out, code)
	}
	return ok(out, code, nil)
}
