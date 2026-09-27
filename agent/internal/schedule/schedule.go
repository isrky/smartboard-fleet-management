// Package schedule enforces the power schedule locally: it warns the user 5
// minutes before the "off" time, powers the board off at that time and
// programs the RTC to wake the board at the next "on" time. Holidays are
// skipped entirely (no on, no off).
package schedule

import (
	"context"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"time"
	_ "time/tzdata" // boards may lack /usr/share/zoneinfo entries; embed them

	"github.com/smartboard-fleet/agent/internal/proto"
)

// WarnBefore is how long before shutdown the user is warned.
const WarnBefore = 5 * time.Minute

// horizonDays bounds the search for the next action (holidays can span weeks).
const horizonDays = 400

// Location resolves the schedule timezone, defaulting to Europe/Istanbul.
func Location(s *proto.PowerSchedule) *time.Location {
	name := "Europe/Istanbul"
	if s != nil && s.Timezone != "" {
		name = s.Timezone
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		loc, _ = time.LoadLocation("Europe/Istanbul")
	}
	return loc
}

func parseHHMM(v string) (h, m int, ok bool) {
	if len(v) != 5 || v[2] != ':' {
		return 0, 0, false
	}
	h, err1 := strconv.Atoi(v[:2])
	m, err2 := strconv.Atoi(v[3:])
	if err1 != nil || err2 != nil || h > 23 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

// next finds the first on/off instant strictly after now.
func next(now time.Time, s *proto.PowerSchedule, pick func(proto.ScheduleDay) *string) (time.Time, bool) {
	if s == nil || !s.Enabled || len(s.Days) == 0 {
		return time.Time{}, false
	}
	loc := Location(s)
	holidays := make(map[string]bool, len(s.Holidays))
	for _, h := range s.Holidays {
		holidays[h] = true
	}
	byDay := map[time.Weekday]proto.ScheduleDay{}
	for _, d := range s.Days {
		if _, dup := byDay[time.Weekday(d.Weekday)]; !dup {
			byDay[time.Weekday(d.Weekday)] = d
		}
	}
	local := now.In(loc)
	y, mo, dd := local.Date()
	for i := range horizonDays {
		day := time.Date(y, mo, dd+i, 12, 0, 0, 0, loc)
		if holidays[day.Format("2006-01-02")] {
			continue
		}
		entry, ok := byDay[day.Weekday()]
		if !ok {
			continue
		}
		v := pick(entry)
		if v == nil {
			continue
		}
		h, m, ok := parseHHMM(*v)
		if !ok {
			continue
		}
		t := time.Date(day.Year(), day.Month(), day.Day(), h, m, 0, 0, loc)
		if t.After(now) {
			return t, true
		}
	}
	return time.Time{}, false
}

// NextOff returns the next shutdown instant after now.
func NextOff(now time.Time, s *proto.PowerSchedule) (time.Time, bool) {
	return next(now, s, func(d proto.ScheduleDay) *string { return d.Off })
}

// NextOn returns the next power-on instant after now.
func NextOn(now time.Time, s *proto.PowerSchedule) (time.Time, bool) {
	return next(now, s, func(d proto.ScheduleDay) *string { return d.On })
}

// Scheduler runs the schedule. Hooks are injected so tests and the fake
// fleet can observe actions without touching the machine.
type Scheduler struct {
	Log      *slog.Logger
	Now      func() time.Time
	Warn     func(ctx context.Context, off time.Time)
	SetWake  func(ctx context.Context, at time.Time) error
	Poweroff func(ctx context.Context) error
	// MaxSleep caps each wait so clock jumps are noticed (default 1 min).
	MaxSleep time.Duration

	mu      sync.Mutex
	sched   *proto.PowerSchedule
	changed chan struct{}
}

// New returns a Scheduler with the given schedule (may be nil).
func New(log *slog.Logger, s *proto.PowerSchedule) *Scheduler {
	return &Scheduler{Log: log, Now: time.Now, MaxSleep: time.Minute, sched: s, changed: make(chan struct{}, 1)}
}

// Set replaces the schedule and re-plans immediately.
func (s *Scheduler) Set(p *proto.PowerSchedule) {
	s.mu.Lock()
	s.sched = p
	s.mu.Unlock()
	select {
	case s.changed <- struct{}{}:
	default:
	}
}

func (s *Scheduler) current() *proto.PowerSchedule {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sched
}

// Run blocks until ctx is cancelled. Timers never sleep longer than a minute
// so wall-clock jumps (NTP, RTC drift) are picked up quickly.
func (s *Scheduler) Run(ctx context.Context) {
	var (
		target  time.Time // pending shutdown instant
		warned  time.Time
		wakeSet time.Time
		replan  = true
	)
	for {
		now := s.Now()
		sched := s.current()
		if replan {
			replan = false
			target, _ = NextOff(now, sched)
			if on, ok := NextOn(now, sched); ok && !on.Equal(wakeSet) && s.SetWake != nil {
				if err := s.SetWake(ctx, on); err != nil {
					s.Log.Warn("rtcwake failed", "err", err)
				} else {
					wakeSet = on
					s.Log.Info("rtc wake programmed", "at", on)
				}
			}
			if !target.IsZero() {
				s.Log.Info("power schedule planned", "nextOff", target)
			}
		}

		if !target.IsZero() {
			if !now.Before(target) {
				late := now.Sub(target)
				if late <= 5*time.Minute {
					s.shutdown(ctx, target, sched)
				} else {
					s.Log.Warn("missed scheduled shutdown", "at", target, "late", late)
				}
				replan = true
				// Leave time for poweroff to happen before re-planning.
				if !sleep(ctx, s.changed, s.MaxSleep) {
					return
				}
				continue
			}
			if !now.Before(target.Add(-WarnBefore)) && !warned.Equal(target) {
				warned = target
				if s.Warn != nil {
					s.Warn(ctx, target)
				}
			}
		}

		wait := s.MaxSleep
		if !target.IsZero() {
			untilTarget := target.Sub(now)
			untilWarn := target.Add(-WarnBefore).Sub(now)
			if untilWarn > 0 && untilWarn < wait {
				wait = untilWarn
			}
			if untilTarget < wait {
				wait = untilTarget
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-s.changed:
			replan = true
		case <-time.After(max(wait, 10*time.Millisecond)):
		}
		// Re-plan hourly-ish anyway so the RTC alarm follows the calendar.
		if s.Now().Sub(now) > time.Hour {
			replan = true
		}
	}
}

func (s *Scheduler) shutdown(ctx context.Context, at time.Time, sched *proto.PowerSchedule) {
	if on, ok := NextOn(at, sched); ok && s.SetWake != nil {
		if err := s.SetWake(ctx, on); err != nil {
			s.Log.Warn("rtcwake failed", "err", err)
		}
	}
	s.Log.Info("scheduled shutdown", "at", at)
	if s.Poweroff != nil {
		if err := s.Poweroff(ctx); err != nil {
			s.Log.Error("scheduled poweroff failed", "err", err)
		}
	}
}

func sleep(ctx context.Context, wake <-chan struct{}, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-wake:
		return true
	case <-time.After(d):
		return true
	}
}

// WakeArgs builds the rtcwake invocation for a wake time.
func WakeArgs(at time.Time) []string {
	return []string{"-m", "no", "-t", fmt.Sprint(at.Unix())}
}
