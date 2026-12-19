package pace

import (
	"math"
	"testing"
	"time"
)

var start = time.Date(2026, time.October, 7, 12, 0, 0, 0, time.UTC)

func day(n int) time.Time { return start.AddDate(0, 0, n) }

func uses(days ...int) []Event {
	out := make([]Event, len(days))
	for i, d := range days {
		out[i] = Event{At: day(d), Qty: 1}
	}
	return out
}

func TestCompute(t *testing.T) {
	tests := []struct {
		name      string
		now       time.Time
		started   time.Time
		months    int
		events    []Event
		known     bool
		usesSeen  int
		perDay    float64
		lookbackD float64
	}{
		{
			name: "peanut butter: three uses since setup, window longer than the history",
			now:  day(62), started: start, months: 3,
			events: uses(11, 28, 56),
			known:  true, usesSeen: 3, perDay: 3.0 / 62, lookbackD: 62,
		},
		{
			name: "two uses is still learning",
			now:  day(62), started: start, months: 3,
			events: uses(11, 28),
			known:  false, usesSeen: 2,
		},
		{
			name: "uses before setup do not count",
			now:  day(62), started: start, months: 3,
			events: append(uses(-5, -1), uses(20, 30)...),
			known:  false, usesSeen: 2,
		},
		{
			name: "a use at the very start instant does not count",
			now:  day(62), started: start, months: 3,
			events: uses(0, 20, 30),
			known:  false, usesSeen: 2,
		},
		{
			name: "three uses on the same day each count",
			now:  day(60), started: start, months: 3,
			events: uses(5, 5, 5),
			known:  true, usesSeen: 3, perDay: 3.0 / 60, lookbackD: 60,
		},
		{
			name: "a burst in the first days is spread over at least two weeks",
			now:  day(2), started: start, months: 3,
			events: uses(1, 1, 2),
			known:  true, usesSeen: 3, perDay: 3.0 / 14, lookbackD: 14,
		},
		{
			name: "window shorter than the history ignores older uses",
			now:  day(200), started: start, months: 1,
			events: uses(10, 20, 30, 180, 190, 195),
			known:  true, usesSeen: 6, perDay: 3.0 / 30, lookbackD: 30,
		},
		{
			name: "too few uses in the window reaches back to the third most recent",
			now:  day(240), started: start, months: 3,
			events: uses(10, 100, 150, 200),
			known:  true, usesSeen: 4, perDay: 3.0 / 140, lookbackD: 140,
		},
		{
			name: "no use for a long time lowers the pace",
			now:  day(300), started: start, months: 3,
			events: uses(10, 20, 30),
			known:  true, usesSeen: 3, perDay: 3.0 / 290, lookbackD: 290,
		},
		{
			name: "measured amounts add up",
			now:  day(60), started: start, months: 3,
			events: []Event{{At: day(10), Qty: 16}, {At: day(30), Qty: 8}, {At: day(50), Qty: 16}},
			known:  true, usesSeen: 3, perDay: 40.0 / 60, lookbackD: 60,
		},
		{
			name: "not started yet is unknown",
			now:  day(60), started: time.Time{}, months: 3,
			events: uses(10, 20, 30),
			known:  false, usesSeen: 0,
		},
		{
			name: "uses in the future are ignored",
			now:  day(60), started: start, months: 3,
			events: uses(10, 20, 70),
			known:  false, usesSeen: 2,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Compute(tt.now, tt.started, tt.months, tt.events)
			if got.Known != tt.known || got.Uses != tt.usesSeen {
				t.Fatalf("known=%v uses=%d, want known=%v uses=%d", got.Known, got.Uses, tt.known, tt.usesSeen)
			}
			if !tt.known {
				return
			}
			if math.Abs(got.PerDay-tt.perDay) > 1e-9 || math.Abs(got.LookbackDays-tt.lookbackD) > 1e-9 {
				t.Fatalf("perDay=%v lookback=%v, want %v and %v", got.PerDay, got.LookbackDays, tt.perDay, tt.lookbackD)
			}
		})
	}
}

func TestParRoundsUpAndNeverBelowOne(t *testing.T) {
	tests := []struct {
		name   string
		perDay float64
		months int
		want   int
	}{
		{"peanut butter over three months", 3.0 / 62, 3, 5},
		{"exact whole number stays", 4.0 / 90, 3, 4},
		{"float noise above a whole number stays", 4.0000000001 / 90, 3, 4},
		{"just over a whole number rounds up", 4.01 / 90, 3, 5},
		{"a tiny pace is still one", 0.001, 1, 1},
		{"no pace is nothing", 0, 3, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Par(tt.perDay, tt.months); got != tt.want {
				t.Fatalf("Par = %d, want %d", got, tt.want)
			}
		})
	}
}
