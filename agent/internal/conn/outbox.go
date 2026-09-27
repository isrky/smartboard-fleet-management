package conn

import (
	"bufio"
	"bytes"
	"errors"
	"os"
	"sync"

	"github.com/smartboard-fleet/agent/internal/state"
)

// DefaultOutboxSize is the number of frames kept while offline.
const DefaultOutboxSize = 500

// Outbox is a bounded FIFO of encoded frames persisted as JSON lines. When
// full, the oldest frame is dropped. An empty path keeps it in memory only.
type Outbox struct {
	mu        sync.Mutex
	path      string
	max       int
	frames    []outFrame
	seq       uint64
	fileLines int
	dropped   int
}

type outFrame struct {
	seq  uint64
	data []byte
}

// OpenOutbox loads an existing outbox file (keeping the newest max frames).
func OpenOutbox(path string, max int) (*Outbox, error) {
	if max <= 0 {
		max = DefaultOutboxSize
	}
	o := &Outbox{path: path, max: max}
	if path == "" {
		return o, nil
	}
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return o, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 32<<20)
	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		o.appendLocked(bytes.Clone(line))
	}
	// A truncated last line (crash mid-write) is simply dropped.
	return o, o.rewriteLocked()
}

func (o *Outbox) appendLocked(frame []byte) {
	o.seq++
	o.frames = append(o.frames, outFrame{seq: o.seq, data: frame})
	if over := len(o.frames) - o.max; over > 0 {
		o.frames = append([]outFrame(nil), o.frames[over:]...)
		o.dropped += over
	}
}

// Push appends a frame (must not contain newlines; compact JSON never does).
func (o *Outbox) Push(frame []byte) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.appendLocked(bytes.Clone(frame))
	if o.path == "" {
		return nil
	}
	if o.fileLines+1 > 2*o.max {
		return o.rewriteLocked()
	}
	f, err := os.OpenFile(o.path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.Write(append(bytes.Clone(frame), '\n')); err != nil {
		return err
	}
	o.fileLines++
	return nil
}

// Len returns the number of queued frames.
func (o *Outbox) Len() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return len(o.frames)
}

// Drain sends queued frames oldest-first. Each frame is removed only after
// send succeeds; on error the remaining frames stay queued.
func (o *Outbox) Drain(send func([]byte) error) (sent int, err error) {
	defer func() {
		o.mu.Lock()
		if e := o.rewriteLocked(); e != nil && err == nil {
			err = e
		}
		o.mu.Unlock()
	}()
	for {
		o.mu.Lock()
		if len(o.frames) == 0 {
			o.mu.Unlock()
			return sent, nil
		}
		head := o.frames[0]
		o.mu.Unlock()

		if err := send(head.data); err != nil {
			return sent, err
		}
		sent++

		o.mu.Lock()
		// Push may have evicted the head meanwhile; remove only if unchanged.
		if len(o.frames) > 0 && o.frames[0].seq == head.seq {
			o.frames = o.frames[1:]
		}
		o.mu.Unlock()
	}
}

func (o *Outbox) rewriteLocked() error {
	if o.path == "" {
		return nil
	}
	var buf bytes.Buffer
	for _, f := range o.frames {
		buf.Write(f.data)
		buf.WriteByte('\n')
	}
	if err := state.WriteFileAtomic(o.path, buf.Bytes(), 0o600); err != nil {
		return err
	}
	o.fileLines = len(o.frames)
	return nil
}
