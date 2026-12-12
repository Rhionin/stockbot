package group_test

import (
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/supply"
)

func TestBuyCountOunceTargetCountsOunces(t *testing.T) {
	small, _, err := product.BaseFromAmount(14.5, "oz")
	if err != nil {
		t.Fatal(err)
	}
	large, _, err := product.BaseFromAmount(29, "oz")
	if err != nil {
		t.Fatal(err)
	}
	goal, _, err := product.BaseFromAmount(24, "oz")
	if err != nil {
		t.Fatal(err)
	}
	members := []group.Member{
		{ProductID: "small", Name: "14.5 oz", NetBase: &small, Dimension: product.DimensionMass, OnHand: 1},
		{ProductID: "large", Name: "29 oz", NetBase: &large, Dimension: product.DimensionMass, OnHand: 0},
	}
	target := group.BuyTarget{HasQuantity: true, Base: goal, Dimension: product.DimensionMass}
	buy, explain := group.BuyCount(target, members, "large", group.UsageRate{})
	if buy != 1 {
		t.Fatalf("buy %d (%s)", buy, explain)
	}
	if explain != "14.5 oz toward 24 oz." {
		t.Fatalf("explain %q", explain)
	}
}

func TestBuyCountMissingSizeDoesNotCountItems(t *testing.T) {
	goal, _, err := product.BaseFromAmount(24, "oz")
	if err != nil {
		t.Fatal(err)
	}
	members := []group.Member{
		{ProductID: "bare", Name: "Can", OnHand: 1},
		{ProductID: "other", Name: "Other", OnHand: 0},
	}
	buy, explain := group.BuyCount(group.BuyTarget{HasQuantity: true, Base: goal, Dimension: product.DimensionMass}, members, "bare", group.UsageRate{})
	if buy != 0 {
		t.Fatalf("buy %d", buy)
	}
	if !strings.Contains(explain, "can't be counted") {
		t.Fatalf("explain %q", explain)
	}
}

func TestBuyCountMonthWindowNeedsThreeUsesThenRoundsUp(t *testing.T) {
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	base, _, err := product.BaseFromAmount(14.5, "oz")
	if err != nil {
		t.Fatal(err)
	}
	members := []group.Member{{ProductID: "small", NetBase: &base, Dimension: product.DimensionMass}}
	started := now.Add(-100 * 24 * time.Hour)
	day := func(n int) time.Time { return started.Add(time.Duration(n) * 24 * time.Hour) }

	if _, ok := supply.DeriveAmount(now, started, 3, []supply.AmountWithdrawal{{At: day(10), Qty: base}, {At: day(40), Qty: base}}); ok {
		t.Fatal("two uses must not be a pace")
	}
	buy, _ := group.BuyCount(group.BuyTarget{WindowMonths: 3}, members, "small", group.UsageRate{})
	if buy != 0 {
		t.Fatalf("unknown pace buy %d", buy)
	}

	outs := []supply.AmountWithdrawal{
		{At: day(10), Qty: base},
		{At: day(40), Qty: base},
		{At: day(70), Qty: base},
	}
	per, ok := supply.DeriveAmount(now, started, 3, outs)
	if !ok {
		t.Fatal("expected a rate")
	}
	buy, explain := group.BuyCount(group.BuyTarget{WindowMonths: 3}, members, "small", group.UsageRate{PerDay: per, OK: true})
	if buy != 3 {
		t.Fatalf("buy %d explain %q per %v", buy, explain, per)
	}

	itemOuts := []supply.AmountWithdrawal{{At: day(10), Qty: 1}, {At: day(40), Qty: 1}, {At: day(70), Qty: 1}}
	itemPer, ok := supply.DeriveAmount(now, started, 3, itemOuts)
	if !ok {
		t.Fatal("expected an item rate")
	}
	unsized := []group.Member{{ProductID: "small", OnHand: 0}}
	buy, explain = group.BuyCount(group.BuyTarget{WindowMonths: 3}, unsized, "small", group.UsageRate{PerDay: itemPer, OK: true, ItemCount: true})
	if buy != 3 || !strings.Contains(explain, "counts items") {
		t.Fatalf("item buy %d explain %q", buy, explain)
	}

	// 3 uses over 90 days is 3 for 3 months. A pace just above that rounds up.
	buy, _ = group.BuyCount(group.BuyTarget{WindowMonths: 3}, unsized, "small", group.UsageRate{PerDay: 3.2 / 90, OK: true, ItemCount: true})
	if buy != 4 {
		t.Fatalf("a pace of 3.2 per window bought %d, want 4", buy)
	}
}
