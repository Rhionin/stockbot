package supply

import (
	"testing"
	"time"
)

var setup = time.Date(2026, time.October, 7, 12, 0, 0, 0, time.UTC)

func at(days int) time.Time { return setup.AddDate(0, 0, days) }

func withdrawals(days ...int) []Withdrawal {
	out := make([]Withdrawal, len(days))
	for i, d := range days {
		out[i] = Withdrawal{At: at(d), Qty: 1}
	}
	return out
}

func stockIns(qty Units, days ...int) []StockIn {
	out := make([]StockIn, len(days))
	for i, d := range days {
		out[i] = StockIn{At: at(d), Qty: qty}
	}
	return out
}

func soloLine(t *testing.T, now time.Time, fact Fact) (Line, bool) {
	t.Helper()
	lines, _ := plan(now, Phase{started: setup}, 3, []Fact{fact})
	if len(lines) > 1 {
		t.Fatalf("lines: %#v", lines)
	}
	if len(lines) == 0 {
		return Line{}, false
	}
	return lines[0], true
}

// Peanut butter: three on the shelf at setup, then a use and a restock every
// few weeks. Before the third use the shelf is simply refilled; from the third
// use on, the pace sets the target.
func TestPlanPeanutButterLearnsFromThreeUses(t *testing.T) {
	uses := []int{11, 28, 56}     // Oct 18, Nov 4, Dec 2
	restocks := []int{15, 37, 58} // Oct 22, Nov 13, Dec 4
	fact := func(nUses, nRestocks int, onHand Units) Fact {
		return Fact{
			Product: "peanut-butter", ItemID: "pb", Name: "Peanut butter", OnHand: onHand,
			StockOuts: withdrawals(uses[:nUses]...),
			StockIns:  stockIns(1, restocks[:nRestocks]...),
		}
	}

	t.Run("two uses, one replaced: owed one", func(t *testing.T) {
		line, ok := soloLine(t, at(30), fact(2, 1, 2))
		if !ok || line.Source != SourceReplace || line.Buy != 1 {
			t.Fatalf("line = %#v ok=%v, want replace 1", line, ok)
		}
	})
	t.Run("two uses, both replaced: nothing owed", func(t *testing.T) {
		if line, ok := soloLine(t, at(40), fact(2, 2, 3)); ok {
			t.Fatalf("line = %#v, want none", line)
		}
	})
	t.Run("three uses: the pace sets the target, rounded up", func(t *testing.T) {
		line, ok := soloLine(t, at(62), fact(3, 3, 3)) // Dec 8
		if !ok || line.Source != SourceRate {
			t.Fatalf("line = %#v ok=%v, want a rate line", line, ok)
		}
		// 3 uses over 62 days is 4.35 for 90 days, so 5. Three are on hand.
		if line.Buy != 2 {
			t.Fatalf("buy = %d, want 2", line.Buy)
		}
	})
	t.Run("enough on the shelf buys nothing", func(t *testing.T) {
		if line, ok := soloLine(t, at(62), fact(3, 3, 5)); ok {
			t.Fatalf("line = %#v, want none", line)
		}
	})
}

// A restock covers the uses before it one unit for one unit. It does not
// cover all of them. Use two, restock one: one is still owed.
func TestPartialRestockLeavesTheRestOwed(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 1,
		StockOuts: withdrawals(10, 12),
		StockIns:  stockIns(1, 15),
	}
	line, ok := soloLine(t, at(20), fact)
	if !ok || line.Source != SourceReplace || line.Buy != 1 {
		t.Fatalf("line = %#v ok=%v, want replace 1", line, ok)
	}
}

func TestRestockBeforeTheUseDoesNotCoverIt(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 2,
		StockOuts: withdrawals(10),
		StockIns:  stockIns(3, 5),
	}
	line, ok := soloLine(t, at(20), fact)
	if !ok || line.Buy != 1 {
		t.Fatalf("line = %#v ok=%v, want replace 1", line, ok)
	}
}

func TestRestockQuantityCoversThatManyUses(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 3,
		StockOuts: withdrawals(10, 12),
		StockIns:  stockIns(3, 15),
	}
	if line, ok := soloLine(t, at(20), fact); ok {
		t.Fatalf("line = %#v, want none", line)
	}
}

// Restocking one member of a group covers one unit, not every member's uses.
func TestGroupRestockOfOneMemberDoesNotEraseTheOthersUses(t *testing.T) {
	creamy := Fact{
		Product: "creamy", ItemID: "creamy", Group: "pb", Name: "Creamy", Rule: "same_as_ran_out",
		OnHand: 0, StockOuts: withdrawals(10, 12),
	}
	crunchy := Fact{
		Product: "crunchy", ItemID: "crunchy", Group: "pb", Name: "Crunchy", Rule: "same_as_ran_out",
		OnHand: 1, StockIns: stockIns(1, 15),
	}
	lines, _ := plan(at(20), Phase{started: setup}, 3, []Fact{creamy, crunchy})
	if len(lines) != 1 || lines[0].Source != SourceReplace || lines[0].Buy != 1 {
		t.Fatalf("lines = %#v, want one replace line for 1", lines)
	}
}

// Three uses in the first two days must not read as a huge pace.
func TestEarlyBurstIsSpreadOverTwoWeeks(t *testing.T) {
	fact := Fact{
		Product: "soda", ItemID: "soda", Name: "Soda", OnHand: 0,
		StockOuts: withdrawals(1, 1, 2),
	}
	line, ok := soloLine(t, at(2), fact)
	if !ok || line.Source != SourceRate {
		t.Fatalf("line = %#v ok=%v, want a rate line", line, ok)
	}
	// 3 uses over the 14-day floor is 19.3 for 90 days, so 20. Without the
	// floor the same burst would ask for 135.
	if line.Buy != 20 {
		t.Fatalf("buy = %d, want 20", line.Buy)
	}
}

// A slow item still gets a target of at least one once its pace is known.
func TestSlowItemTargetIsAtLeastOne(t *testing.T) {
	fact := Fact{
		Product: "vanilla", ItemID: "vanilla", Name: "Vanilla", OnHand: 0,
		StockOuts: withdrawals(10, 100, 200),
	}
	line, ok := soloLine(t, at(240), fact)
	// 3 uses over the 230 days back to the third most recent: 1.17 for 90 days, so 2.
	if !ok || line.Source != SourceRate || line.Buy != 2 {
		t.Fatalf("line = %#v ok=%v, want a rate line for 2", line, ok)
	}
}

// Stopping use lowers the pace without any extra rule.
func TestPaceFallsWhenUseStops(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 0,
		StockOuts: withdrawals(10, 20, 30),
	}
	soon, ok := soloLine(t, at(40), fact)
	if !ok {
		t.Fatal("expected a line")
	}
	later, ok := soloLine(t, at(300), fact)
	if !ok {
		t.Fatal("expected a line")
	}
	if later.Buy >= soon.Buy {
		t.Fatalf("buy after a long pause = %d, want fewer than %d", later.Buy, soon.Buy)
	}
}

func TestUsesBeforeSetupDoNotCount(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 0,
		StockOuts: withdrawals(-3, -2, 5),
	}
	// Fact loading drops uses at or before the start; the pace must too.
	line, ok := soloLine(t, at(20), fact)
	if ok && line.Source == SourceRate {
		t.Fatalf("line = %#v, a rate needs three uses since setup", line)
	}
}

func TestPaceViewReasons(t *testing.T) {
	phase := Phase{started: setup}
	pb := func(nUses int, onHand Units) Fact {
		return Fact{
			Product: "pb", ItemID: "pb", Name: "Peanut butter", OnHand: onHand,
			StockOuts: withdrawals([]int{11, 28, 56}[:nUses]...),
			StockIns:  stockIns(1, []int{15, 37, 58}[:nUses]...),
		}
	}
	t.Run("learning shows how many uses so far", func(t *testing.T) {
		view := paceFor(at(40), phase, 3, []Fact{pb(2, 3)}, "pb", "")
		if view.Known || view.UsesSoFar != 2 || view.UsesNeeded != 3 || view.Reason.Kind != ReasonReplace {
			t.Fatalf("view = %+v", view)
		}
	})
	t.Run("known pace and buying", func(t *testing.T) {
		view := paceFor(at(62), phase, 3, []Fact{pb(3, 3)}, "pb", "")
		r := view.Reason
		if !view.Known || r.Kind != ReasonRate || r.Buy != 2 || r.Target != 5 || r.OnHand != 3 || r.Months != 3 || r.Need <= 4 || r.Need > 5 {
			t.Fatalf("view = %+v", view)
		}
	})
	t.Run("known pace and enough on hand", func(t *testing.T) {
		view := paceFor(at(62), phase, 3, []Fact{pb(3, 6)}, "pb", "")
		if r := view.Reason; r.Kind != ReasonRate || r.Buy != 0 || r.Target != 5 {
			t.Fatalf("reason = %+v", r)
		}
	})
	t.Run("still setting up", func(t *testing.T) {
		view := paceFor(at(62), Phase{}, 3, []Fact{pb(3, 3)}, "pb", "")
		if view.Reason.Kind != ReasonOpening {
			t.Fatalf("reason = %+v", view.Reason)
		}
	})
	t.Run("a grouped item points at its group", func(t *testing.T) {
		member := pb(3, 3)
		member.Group = "spreads"
		view := paceFor(at(62), phase, 3, []Fact{member}, "pb", "")
		if view.Reason.Kind != ReasonInGroup || view.Reason.GroupID != "spreads" {
			t.Fatalf("reason = %+v", view.Reason)
		}
	})
	t.Run("an item that isn't there has no reason", func(t *testing.T) {
		view := paceFor(at(62), phase, 3, []Fact{pb(3, 3)}, "missing", "")
		if view.Reason.Kind != ReasonNone {
			t.Fatalf("reason = %+v", view.Reason)
		}
	})
}

func TestRateNoteShowsSlowPacesHonestly(t *testing.T) {
	if got := noteRate(0.4, 2, 3); got != "about 0.4 a month, so 2 for 3 months." {
		t.Fatalf("slow note = %q", got)
	}
	if got := noteRate(1.45, 5, 3); got != "about 2 a month, so 5 for 3 months." {
		t.Fatalf("note = %q", got)
	}
}

// A household that doesn't restock has window 0: a known pace must not make a par.
func TestNoRestockHouseholdGetsNoRateLine(t *testing.T) {
	fact := Fact{
		Product: "oats", ItemID: "oats", Name: "Oats", OnHand: 0,
		StockOuts: withdrawals(10, 20, 30),
	}
	lines, _ := plan(at(40), Phase{started: setup}, 0, []Fact{fact})
	if len(lines) != 0 {
		t.Fatalf("lines = %#v, want none", lines)
	}
}
