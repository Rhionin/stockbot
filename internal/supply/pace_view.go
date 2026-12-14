package supply

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/Rhionin/stockbot/internal/pace"
	"github.com/Rhionin/stockbot/internal/restock"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ReasonKind names the rule behind a Reason, shown on the item and group pages.
type ReasonKind string

const (
	ReasonNone        ReasonKind = "none"
	ReasonOpening     ReasonKind = "opening"
	ReasonDontRestock ReasonKind = "dont_restock"
	ReasonManual      ReasonKind = "manual"
	ReasonInGroup     ReasonKind = "in_group"
	ReasonFixed       ReasonKind = "fixed"
	ReasonGoal        ReasonKind = "goal"
	ReasonRate        ReasonKind = "rate"
	ReasonReplace     ReasonKind = "replace"
)

// Reason is why an item or group is, or is not, being bought. The client
// writes the sentence.
type Reason struct {
	Kind   ReasonKind `json:"kind"`
	Buy    int        `json:"buy"`
	Target int        `json:"target,omitempty"`
	// Need is what Months lasts at the pace, before Target rounds it up.
	Need    float64 `json:"need,omitempty"`
	OnHand  int     `json:"onHand"`
	Months  int     `json:"months,omitempty"`
	Owed    int     `json:"owed,omitempty"`
	GroupID string  `json:"groupId,omitempty"`
	Note    string  `json:"note,omitempty"`
}

// PaceView is the household's pace for one item or group, and the reason
// behind its shopping line. PerDay counts units used per day.
type PaceView struct {
	Known  bool
	PerDay float64
	// Started is when household began tracking; earlier moves are starting stock.
	Started time.Time
	// WindowFrom, WindowDays and Counted say how PerDay was worked out: Counted
	// units used over the WindowDays that start at WindowFrom.
	WindowFrom time.Time
	WindowDays float64
	Counted    float64
	UsesSoFar  int
	UsesNeeded int
	Reason     Reason
}

// PaceFor reads the pace of one item, or of a group when groupID is set, in
// the caller's transaction. It writes nothing.
func PaceFor(ctx context.Context, scope tenant.Scope, tx *sql.Tx, now time.Time, itemID, groupID string) (PaceView, error) {
	if err := scope.Require(); err != nil {
		return PaceView{}, err
	}
	phase, err := readPhase(ctx, scope, tx)
	var unreadable *time.ParseError
	if errors.As(err, &unreadable) {
		// A start stamp that can't be read is the same as not finished setting up.
		phase, err = Phase{}, nil
	}
	if err != nil {
		return PaceView{}, err
	}
	months, err := readMonths(ctx, scope, tx)
	if err != nil {
		// An unreadable supply length shouldn't stop History. Use the default.
		months = DefaultMonths
	}
	facts, err := loadFacts(ctx, scope, tx, phase)
	if err != nil {
		return PaceView{}, err
	}
	return paceFor(now, phase, months, facts, itemID, groupID), nil
}

func paceFor(now time.Time, phase Phase, account Months, facts []Fact, itemID, groupID string) PaceView {
	view := PaceView{UsesNeeded: pace.MinUses, Reason: Reason{Kind: ReasonNone}}
	var members []Fact
	for _, fact := range facts {
		if groupID != "" && string(fact.Group) == groupID {
			members = append(members, fact)
		}
		if groupID == "" && fact.ItemID == itemID {
			members = append(members, fact)
		}
	}
	if len(members) == 0 {
		return view
	}
	var onHand Units
	for _, member := range members {
		onHand += member.OnHand
	}
	reason := Reason{OnHand: int(onHand)}
	started, ok := phase.StartedAt()
	if !ok {
		reason.Kind = ReasonOpening
		view.Reason = reason
		return view
	}
	view.Started = started

	head := members[0]
	solo := head
	if groupID == "" && head.Group == "" && head.Resolved.Level != "" {
		solo = withResolvedOverride(head)
	}
	window := itemWindow(solo, account)
	if groupID != "" || head.Group != "" {
		window = groupWindow(head, account)
	}
	reason.Months = int(window)

	events := make([]pace.Event, 0)
	for _, out := range itemOuts(members) {
		events = append(events, pace.Event{At: out.At, Qty: float64(out.Qty)})
	}
	result := pace.Compute(now, started, int(window), events)
	view.Known = result.Known
	view.PerDay = result.PerDay
	view.WindowFrom = result.LookbackFrom
	view.WindowDays = result.LookbackDays
	view.Counted = result.Counted
	view.UsesSoFar = result.Uses

	lines, _ := plan(now, phase, account, facts)
	buy := 0
	note := ""
	for _, line := range lines {
		sameGroup := groupID != "" && line.GroupID == groupID
		sameItem := groupID == "" && head.Group == "" && line.GroupID == "" && line.Product == head.Product
		if sameGroup || sameItem {
			buy = int(line.Buy)
			note = line.Note
			if line.Source == SourceManual {
				reason.Kind = ReasonManual
			}
		}
	}
	reason.Buy = buy
	reason.Note = note
	if reason.Kind == ReasonManual {
		view.Reason = reason
		return view
	}

	switch {
	case groupID == "" && head.Group != "":
		reason.Kind = ReasonInGroup
		reason.GroupID = string(head.Group)
	case groupID == "" && head.NoRestock,
		groupID == "" && head.Resolved.Level != "" && head.Resolved.Target.Value == 0,
		groupID != "" && groupTargetIsZero(members):
		reason.Kind = ReasonDontRestock
	case groupID == "" && solo.Resolved.Target.Kind == restock.KindAmount && solo.Resolved.Target.Value > 0:
		reason.Kind = ReasonFixed
		reason.Target = int(solo.Resolved.Target.Value)
	case groupID == "" && solo.Override.kind == overrideQuantity:
		reason.Kind = ReasonFixed
		reason.Target = int(solo.Override.units)
	case groupID != "" && (head.GroupItems > 0 || head.GroupHasQty):
		reason.Kind = ReasonGoal
	case view.Known || (groupID != "" && groupRate(now, phase, members, window).OK):
		reason.Kind = ReasonRate
		if groupID == "" {
			reason.Target = pace.Par(result.PerDay, int(window))
			reason.Need = result.PerDay * float64(window) * pace.MonthDays
		}
	default:
		reason.Kind = ReasonReplace
		if groupID != "" {
			reason.Owed = int(groupUnreplaced(poolResolvedGroup(members)))
		} else {
			reason.Owed = int(unreplacedQty(head))
		}
	}
	view.Reason = reason
	return view
}
