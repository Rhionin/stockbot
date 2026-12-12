// Package pace is the one calculation of how fast a household uses something.
// The supply plan and the History page both call it, so they cannot disagree.
package pace

import (
	"math"
	"sort"
	"time"
)

const (
	// MinUses is how many uses it takes to know a pace. Before that the shelf
	// is simply refilled with what was used.
	MinUses = 3
	// MinLookback keeps a burst in the first days from reading as a huge pace.
	MinLookback = 14 * 24 * time.Hour
	// MonthDays is the length of a supply month.
	MonthDays = 30
)

// Event is one use. Qty is the amount used: 1 for an item, or a measured
// amount for a sized group.
type Event struct {
	At  time.Time
	Qty float64
}

// Result is the pace over the lookback. PerDay is in Qty's unit.
type Result struct {
	Known bool
	// Uses is how many uses have happened since the start, known or not.
	Uses         int
	PerDay       float64
	LookbackFrom time.Time
	LookbackDays float64
	// Counted is the amount used inside the lookback: PerDay times LookbackDays.
	Counted float64
}

// Compute is the household's pace.
//
// Only uses strictly after started count, and every use counts: several in
// one day are several uses. The lookback is the supply window of `months`
// ending now, never before started. If it holds fewer than MinUses uses it
// reaches back to the third most recent use. It is never shorter than
// MinLookback. Pace is the amount used in the lookback divided by its length.
// A stretch without use shortens nothing, so it lowers the pace by itself.
func Compute(now, started time.Time, months int, events []Event) Result {
	if started.IsZero() {
		return Result{}
	}
	now = now.UTC()
	started = started.UTC()
	uses := make([]Event, 0, len(events))
	for _, e := range events {
		at := e.At.UTC()
		if e.Qty > 0 && at.After(started) && !at.After(now) {
			uses = append(uses, Event{At: at, Qty: e.Qty})
		}
	}
	sort.Slice(uses, func(i, j int) bool { return uses[i].At.Before(uses[j].At) })
	result := Result{Uses: len(uses)}
	if len(uses) < MinUses {
		return result
	}

	from := now.Add(-time.Duration(months*MonthDays) * 24 * time.Hour)
	if from.Before(started) {
		from = started
	}
	inside := 0
	for _, e := range uses {
		if !e.At.Before(from) {
			inside++
		}
	}
	if inside < MinUses {
		from = uses[len(uses)-MinUses].At
	}
	length := now.Sub(from)
	if length < MinLookback {
		length = MinLookback
	}
	var total float64
	for _, e := range uses {
		if !e.At.Before(from) {
			total += e.Qty
		}
	}
	days := length.Hours() / 24
	result.Known = true
	result.PerDay = total / days
	result.Counted = total
	result.LookbackFrom = from
	result.LookbackDays = days
	return result
}

// Par is the units to keep for a window of `months`, always rounded up and
// never below 1 once a pace is known.
func Par(perDay float64, months int) int {
	return CeilUnits(perDay * float64(months*MonthDays))
}

// CeilUnits rounds a unit count up, ignoring float noise just above a whole
// number, and never returns less than 1 for a positive amount.
func CeilUnits(x float64) int {
	if x <= 0 {
		return 0
	}
	n := int(math.Ceil(x - 1e-9))
	if n < 1 {
		return 1
	}
	return n
}
