package history

import (
	"math"
	"time"

	"github.com/Rhionin/stockbot/internal/pace"
	"github.com/Rhionin/stockbot/internal/supply"
)

// sparkDays is how many days the use chart covers.
const sparkDays = 30

// Pace is the household's rate for one product or one group. It comes from
// the same calculation the shopping plan uses, so the two never disagree.
// DaysBetweenUses is how long one unit lasts, "about 1 every N days".
// While the pace is unknown, UsesSoFar of UsesNeeded uses have been seen.
type Pace struct {
	Known           bool    `json:"known"`
	DaysBetweenUses float64 `json:"daysBetweenUses,omitempty"`
	DaysLeft        int     `json:"daysLeft,omitempty"`
	DaysLeftKnown   bool    `json:"daysLeftKnown"`
	UsesSoFar       int     `json:"usesSoFar"`
	UsesNeeded      int     `json:"usesNeeded"`
	// TrackingSince is when counting began. Moves before it are starting stock.
	TrackingSince string `json:"trackingSince,omitempty"`
	// WindowStart, WindowDays and WindowCount show the sum behind
	// DaysBetweenUses: WindowCount used over WindowDays from WindowStart.
	WindowStart string  `json:"windowStart,omitempty"`
	WindowDays  float64 `json:"windowDays,omitempty"`
	WindowCount float64 `json:"windowCount,omitempty"`
	Sparkline   []int   `json:"sparkline"`
}

// paceFromView turns the shared pace into what the History page shows.
func paceFromView(now time.Time, onHand int, shared supply.PaceView, uses []time.Time) Pace {
	out := Pace{
		UsesSoFar:  shared.UsesSoFar,
		UsesNeeded: pace.MinUses,
		Sparkline:  sparkline(now, uses),
	}
	if !shared.Started.IsZero() {
		out.TrackingSince = shared.Started.UTC().Format(time.RFC3339)
	}
	if !shared.Known || shared.PerDay <= 0 {
		return out
	}
	days := roundTenth(1 / shared.PerDay)
	if days <= 0 {
		return out
	}
	out.Known = true
	out.WindowStart = shared.WindowFrom.UTC().Format(time.RFC3339)
	out.WindowDays = roundTenth(shared.WindowDays)
	out.WindowCount = shared.Counted
	out.DaysBetweenUses = days
	out.DaysLeftKnown = true
	out.DaysLeft = int(math.Floor(float64(onHand) / shared.PerDay))
	return out
}

func sparkline(now time.Time, recent []time.Time) []int {
	if len(recent) == 0 {
		return []int{}
	}
	end := now.UTC().Truncate(24 * time.Hour)
	start := end.AddDate(0, 0, -(sparkDays - 1))
	buckets := make([]int, sparkDays)
	for _, at := range recent {
		idx := int(at.UTC().Truncate(24*time.Hour).Sub(start).Hours() / 24)
		if idx >= 0 && idx < len(buckets) {
			buckets[idx]++
		}
	}
	return buckets
}

func roundTenth(v float64) float64 {
	return math.Round(v*10) / 10
}
