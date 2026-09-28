package tunnel

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/creack/pty"

	"github.com/smartboard-fleet/agent/internal/proto"
	"github.com/smartboard-fleet/agent/internal/session"
)

// Terminal is a running shell on a pseudo-terminal. Read returns its output,
// Write feeds it keystrokes and Close ends the shell.
type Terminal interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
}

// PTYBackend starts a shell with the given window size.
type PTYBackend func(ctx context.Context, cols, rows int) (Terminal, error)

// Shell is the web terminal's login shell.
var Shell = []string{"/bin/bash", "-l"}

type shell struct {
	*os.File // PTY master
	cmd      *exec.Cmd
	exited   chan struct{}
}

// StartShell runs Shell as root in its own session with the PTY as its
// controlling terminal.
func StartShell(_ context.Context, cols, rows int) (Terminal, error) {
	if _, err := os.Stat(Shell[0]); err != nil {
		return nil, fmt.Errorf("shell: %w", err)
	}
	cmd := exec.Command(Shell[0], Shell[1:]...)
	cmd.Dir = "/root"
	if d, err := os.Open(cmd.Dir); err != nil { // missing, or not root (tests)
		cmd.Dir = "/"
	} else {
		d.Close()
	}
	cmd.Env = []string{"PATH=" + session.PathEnv, "LANG=C.UTF-8", "TERM=xterm-256color",
		"COLORTERM=truecolor", "HOME=/root", "USER=root", "LOGNAME=root", "SHELL=" + Shell[0]}
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, err
	}
	s := &shell{File: f, cmd: cmd, exited: make(chan struct{})}
	go func() { _ = cmd.Wait(); close(s.exited) }()
	return s, nil
}

func (s *shell) Resize(cols, rows int) error {
	return pty.Setsize(s.File, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

// Close hangs up the shell's session (like a dropped SSH connection), kills it
// if it lingers, then releases the PTY.
func (s *shell) Close() error {
	pid := s.cmd.Process.Pid // session leader: its pid is the process group id
	_ = syscall.Kill(-pid, syscall.SIGHUP)
	select {
	case <-s.exited:
	case <-time.After(3 * time.Second):
		_ = syscall.Kill(-pid, syscall.SIGKILL)
	}
	return s.File.Close()
}

// ptyWriter decodes browser payloads for a Terminal. Keystrokes are queued
// to a goroutine so a shell that stops reading its input can never block the
// agent's gateway read loop.
type ptyWriter struct {
	t    Terminal
	q    chan []byte
	done chan struct{}
}

const ptyInputBacklog = 256

func newPTYWriter(t Terminal) *ptyWriter {
	w := &ptyWriter{t: t, q: make(chan []byte, ptyInputBacklog), done: make(chan struct{})}
	go func() {
		for {
			select {
			case b := <-w.q:
				if _, err := w.t.Write(b); err != nil {
					return
				}
			case <-w.done:
				return
			}
		}
	}()
	return w
}

func (w *ptyWriter) handle(data []byte) error {
	if len(data) == 0 {
		return nil
	}
	switch data[0] {
	case proto.PTYInput:
		if len(data) == 1 {
			return nil
		}
		select {
		case w.q <- append([]byte(nil), data[1:]...): // data aliases the frame buffer
			return nil
		default:
			return errors.New("terminal input backlog full")
		}
	case proto.PTYResize:
		cols, rows, err := proto.DecodePTYResize(data)
		if err != nil {
			return err
		}
		return w.t.Resize(cols, rows)
	default:
		return fmt.Errorf("unknown terminal payload type %#x", data[0])
	}
}

func (w *ptyWriter) close() { close(w.done) }
