package supply

import (
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

func TestUsageFromMembers(t *testing.T) {
	base, dimension, err := product.BaseFromAmount(16, "oz")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	started := now.Add(-90 * 24 * time.Hour)
	firstIn := started.Add(time.Second)
	sized := []Fact{{
		Product:      "powder",
		NetBase:      &base,
		NetDimension: dimension,
		StockIns:     []StockIn{{At: firstIn, Qty: 1}},
		StockOuts: []Withdrawal{
			{At: firstIn.Add(20 * 24 * time.Hour), Qty: 1},
			{At: firstIn.Add(45 * 24 * time.Hour), Qty: 1},
			{At: firstIn.Add(70 * 24 * time.Hour), Qty: 1},
		},
	}}
	phase := Phase{started: started}

	got := usageFromMembers(now, phase, sized, 3)
	if got == nil || got.PerMonth != 16 || got.Unit != "oz" {
		t.Fatalf("usage = %+v, want 16 oz per month", got)
	}

	counted := []Fact{{
		Product:   "powder",
		StockIns:  sized[0].StockIns,
		StockOuts: sized[0].StockOuts,
	}}
	if usageFromMembers(now, phase, counted, 3) != nil {
		t.Fatal("an item-count rate is not an amount")
	}
	if usageFromMembers(now, Phase{}, sized, 3) != nil {
		t.Fatal("opening has no measured rate")
	}
	if usageFromMembers(now, phase, nil, 3) != nil {
		t.Fatal("a group with no members has no rate")
	}
}
