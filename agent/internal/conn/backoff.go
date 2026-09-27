package conn

import (
	"math/rand/v2"
	"time"
)

// Backoff is exponential backoff with full jitter: the delay for attempt n
// is uniformly random in [0, min(Max, Min*2^n)], but never below Floor.
type Backoff struct {
	Min   time.Duration
	Max   time.Duration
	Floor time.Duration // lower bound, avoids hot loops (default 0)
}

// DefaultBackoff matches the spec: 1 s -> 5 min, full jitter. A 250 ms floor
// keeps a flapping gateway from being hammered.
var DefaultBackoff = Backoff{Min: time.Second, Max: 5 * time.Minute, Floor: 250 * time.Millisecond}

// Cap returns the upper bound for attempt n (0-based).
func (b Backoff) Cap(attempt int) time.Duration {
	if attempt < 0 {
		attempt = 0
	}
	c := b.Min
	for range attempt {
		if c >= b.Max/2 {
			return b.Max
		}
		c *= 2
	}
	return min(c, b.Max)
}

// Delay returns a jittered delay for attempt n.
func (b Backoff) Delay(attempt int) time.Duration {
	c := b.Cap(attempt)
	d := time.Duration(rand.Int64N(int64(c) + 1))
	return max(d, min(b.Floor, c))
}
