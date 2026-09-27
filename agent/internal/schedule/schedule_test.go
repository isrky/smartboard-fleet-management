package schedule

import (
	"context"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/smartboard-fleet/agent/internal/proto"
)

func sp(s string) *string { return &s }

// Weekdays 08:00-17:30, Friday off at 16:00, weekend nothing.
func testSchedule() *proto.PowerSchedule {
	s := &proto.PowerSchedule{Enabled: true, Timezone: "Europe/Istanbul", Holidays: []string{"2026-10-29"}}
	for wd := 1; wd <= 4; wd++ {
		s.Days = append(s.Days, proto.ScheduleDay{Weekday: wd, On: sp("08:00"), Off: sp("17:30")})
	}
	s.Days = append(s.Days,
		proto.ScheduleDay{Weekday: 5, On: sp("08:00"), Off: sp("16:00")},
		proto.ScheduleDay{Weekday: 6, On: nil, Off: nil},
		proto.ScheduleDay{Weekday: 0, On: nil, Off: nil},
	)
	return s
}

func TestNextActions(t *testing.T) {
	ist, _ := time.LoadLocation("Europe/Istanbul")
	at := func(s string) time.Time {
		tm, err := time.ParseInLocation("2006-01-02 15:04", s, ist)
		if err != nil {
			t.Fatal(err)
		}
		return tm
	}
	s := testSchedule()
	cases := []struct {
		name    string
		now     string
		off, on string // "" = none
		sched   *proto.PowerSchedule
	}{
		// 2026-10-26 is a Monday.
		{"monday morning", "2026-10-26 07:00", "2026-10-26 17:30", "2026-10-26 08:00", s},
		{"monday midday", "2026-10-26 12:00", "2026-10-26 17:30", "2026-10-27 08:00", s},
		{"exactly at off is not after", "2026-10-26 17:30", "2026-10-27 17:30", "2026-10-27 08:00", s},
		{"monday evening", "2026-10-26 20:00", "2026-10-27 17:30", "2026-10-27 08:00", s},
		// 29 Oct (Thursday, Republic Day) is a holiday: no on and no off.
		{"eve of holiday", "2026-10-28 18:00", "2026-10-30 16:00", "2026-10-30 08:00", s},
		{"on holiday", "2026-10-29 09:00", "2026-10-30 16:00", "2026-10-30 08:00", s},
		// Friday evening -> Monday.
		{"friday evening", "2026-10-30 16:30", "2026-11-02 17:30", "2026-11-02 08:00", s},
		{"saturday", "2026-10-31 10:00", "2026-11-02 17:30", "2026-11-02 08:00", s},
		// Istanbul is UTC+3 all year: 17:30 local = 14:30 UTC.
		{"utc input", "2026-10-26 17:29", "2026-10-26 17:30", "2026-10-27 08:00", s},
		{"disabled", "2026-10-26 07:00", "", "", &proto.PowerSchedule{Enabled: false, Timezone: "Europe/Istanbul", Days: s.Days}},
		{"nil", "2026-10-26 07:00", "", "", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			now := at(c.now)
			if c.name == "utc input" {
				now = now.UTC()
			}
			off, okOff := NextOff(now, c.sched)
			on, okOn := NextOn(now, c.sched)
			check := func(label string, got time.Time, ok bool, want string) {
				t.Helper()
				if want == "" {
					if ok {
						t.Errorf("%s: got %v, want none", label, got)
					}
					return
				}
				if !ok || !got.Equal(at(want)) {
					t.Errorf("%s: got %v (%v), want %s", label, got.In(ist), ok, want)
				}
			}
			check("off", off, okOff, c.off)
			check("on", on, okOn, c.on)
		})
	}
}

func TestNextOffOtherTimezone(t *testing.T) {
	s := &proto.PowerSchedule{Enabled: true, Timezone: "UTC",
		Days: []proto.ScheduleDay{{Weekday: 1, On: nil, Off: sp("17:30")}}, Holidays: []string{}}
	now := time.Date(2026, 10, 26, 10, 0, 0, 0, time.UTC)
	off, ok := NextOff(now, s)
	if !ok || !off.Equal(time.Date(2026, 10, 26, 17, 30, 0, 0, time.UTC)) {
		t.Fatalf("got %v", off)
	}
}

func TestSchedulerWarnsAndPowersOff(t *testing.T) {
	var mu sync.Mutex
	// Virtual clock that starts 5m0.2s before Monday 17:30 and advances in real time x1.
	ist, _ := time.LoadLocation("Europe/Istanbul")
	off := time.Date(2026, 10, 26, 17, 30, 0, 0, ist)
	start := time.Now()
	base := off.Add(-WarnBefore - 200*time.Millisecond)
	var warned, powered, wake []time.Time
	done := make(chan struct{})
	sch := New(slog.New(slog.DiscardHandler), testSchedule())
	sch.MaxSleep = 20 * time.Millisecond
	// Fast-forward: once warned, jump the clock to the off time.
	var jumped time.Duration
	sch.Now = func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return base.Add(time.Since(start) + jumped)
	}
	sch.Warn = func(_ context.Context, at time.Time) {
		mu.Lock()
		warned = append(warned, at)
		jumped = WarnBefore
		mu.Unlock()
	}
	sch.SetWake = func(_ context.Context, at time.Time) error {
		mu.Lock()
		wake = append(wake, at)
		mu.Unlock()
		return nil
	}
	sch.Poweroff = func(context.Context) error {
		now := sch.Now()
		mu.Lock()
		powered = append(powered, now)
		mu.Unlock()
		close(done)
		return nil
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	go sch.Run(ctx)
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal("scheduler never powered off")
	}
	cancel()
	mu.Lock()
	defer mu.Unlock()
	if len(warned) != 1 || !warned[0].Equal(off) {
		t.Fatalf("warned %v", warned)
	}
	tomorrow := time.Date(2026, 10, 27, 8, 0, 0, 0, ist)
	if len(wake) == 0 || !wake[len(wake)-1].Equal(tomorrow) {
		t.Fatalf("wake %v", wake)
	}
	if len(powered) != 1 {
		t.Fatalf("powered %v", powered)
	}
	if got := WakeArgs(tomorrow); got[3] != "1793077200" {
		t.Fatalf("wake args %v", got)
	}
}
