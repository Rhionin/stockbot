package supply

import (
	"fmt"
	"math"
	"time"

	"github.com/Rhionin/stockbot/internal/pace"
)

// AmountWithdrawal is one consumption moment.
// Qty is an item count or a measured amount in one unit.
type AmountWithdrawal struct {
	At  time.Time
	Qty float64
}

// DeriveAmount is the household rate in Qty's unit per day, over the supply
// window of `months`. ok is false until three uses have happened since the
// household started. See pace.Compute for the lookback.
func DeriveAmount(now, started time.Time, months Months, outs []AmountWithdrawal) (perDay float64, ok bool) {
	events := make([]pace.Event, len(outs))
	for i, o := range outs {
		events[i] = pace.Event{At: o.At, Qty: o.Qty}
	}
	result := pace.Compute(now, started, int(months), events)
	return result.PerDay, result.Known
}

// derive is the item-count rate.
func derive(now, started time.Time, months Months, outs []Withdrawal) (perDay float64, ok bool) {
	measured := make([]AmountWithdrawal, len(outs))
	for i, o := range outs {
		measured[i] = AmountWithdrawal{At: o.At, Qty: float64(o.Qty)}
	}
	return DeriveAmount(now, started, months, measured)
}

// noteRate says the pace in uses a month. A pace under one a month shows one
// decimal, so a slow item doesn't read as one a month. Otherwise it rounds up.
func noteRate(perMonth float64, par int, window Months) string {
	if perMonth < 1 {
		return fmt.Sprintf("about %.1f a month, so %d for %d months.", perMonth, par, int(window))
	}
	return fmt.Sprintf("about %d a month, so %d for %d months.", pace.CeilUnits(perMonth), par, int(window))
}

func noteReplace(q Units) string {
	return fmt.Sprintf("replacing %d you used", int(q))
}

func roundHalfUp(x float64) int {
	if x <= 0 {
		return 0
	}
	return int(math.Floor(x + 0.5))
}
