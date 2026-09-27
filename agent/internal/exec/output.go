package exec

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	osexec "os/exec"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

// MaxOutput is the maximum size of cmd.result.output.
const MaxOutput = 64 << 10

// TailBuffer keeps the last Max bytes written to it and counts the rest.
type TailBuffer struct {
	Max     int
	mu      sync.Mutex
	buf     []byte
	dropped int64
}

func (t *TailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	max := t.Max
	if max <= 0 {
		max = MaxOutput
	}
	t.buf = append(t.buf, p...)
	if over := len(t.buf) - max; over > 0 {
		t.dropped += int64(over)
		t.buf = append(t.buf[:0], t.buf[over:]...)
	}
	return len(p), nil
}

// String returns the retained output (valid UTF-8, at most Max bytes),
// prefixed with a truncation marker when data was dropped.
func (t *TailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	max := t.Max
	if max <= 0 {
		max = MaxOutput
	}
	return truncTail(string(t.buf), t.dropped, max)
}

// Truncate keeps the last max bytes of s (with a marker).
func Truncate(s string, max int) string { return truncTail(s, 0, max) }

func truncTail(s string, dropped int64, max int) string {
	s = strings.ToValidUTF8(s, "�")
	if dropped == 0 && len(s) <= max {
		return s
	}
	total := dropped + int64(len(s))
	marker := fmt.Sprintf("[... %d bytes truncated ...]\n", total-int64(max))
	keep := max - len(marker)
	if keep < 0 {
		keep = 0
	}
	if len(s) > keep {
		s = s[len(s)-keep:]
		// don't start in the middle of a rune
		for len(s) > 0 && !utf8.RuneStart(s[0]) {
			s = s[1:]
		}
	}
	return marker + s
}

// Run executes cmd with stdout+stderr captured into a TailBuffer. onLine,
// if set, receives each output line. The whole process group is killed on
// ctx cancellation. exitCode is nil if the process did not start or was
// killed by a signal.
func Run(ctx context.Context, cmd *osexec.Cmd, onLine func(string)) (output string, exitCode *int, err error) {
	return RunWith(ctx, cmd, RunOptions{OnLine: onLine})
}

// RunOptions tunes RunWith.
type RunOptions struct {
	OnLine     func(string) // called for every output line
	AfterStart func()       // called once the process has started
}

// RunWith is Run with extra hooks.
func RunWith(ctx context.Context, cmd *osexec.Cmd, opt RunOptions) (output string, exitCode *int, err error) {
	onLine := opt.OnLine
	tb := &TailBuffer{Max: MaxOutput}
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = 5 * time.Second
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			line := sc.Text()
			_, _ = tb.Write([]byte(line + "\n"))
			if onLine != nil {
				onLine(line)
			}
		}
		_, _ = io.Copy(tb, pr) // drain on scanner error (very long line)
	}()

	if err := cmd.Start(); err != nil {
		pw.Close()
		<-done
		return tb.String(), nil, err
	}
	if opt.AfterStart != nil {
		opt.AfterStart()
	}
	werr := cmd.Wait()
	pw.Close()
	<-done

	if cmd.ProcessState != nil && cmd.ProcessState.Exited() {
		exitCode = new(int)
		*exitCode = cmd.ProcessState.ExitCode()
	}
	if ctx.Err() != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return tb.String(), exitCode, errors.New("timeout")
		}
		return tb.String(), exitCode, errors.New("cancelled")
	}
	return tb.String(), exitCode, werr
}
