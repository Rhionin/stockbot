package server

import (
	"testing"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/shopping"
)

func TestCountReplanShortNowStatusDistinctLineKeys(t *testing.T) {
	adj := 1
	items := []api.ShoppingListStatusEntryResponse{{
		ShoppingListEntryResponse: api.ShoppingListEntryResponse{
			ItemID: "i1", LineKey: shopping.ItemLineKey("i1"), Quantity: 2, Adjustment: &adj,
		},
		Name: "A",
	}, {
		ShoppingListEntryResponse: api.ShoppingListEntryResponse{
			ItemID: "i2", LineKey: shopping.ItemLineKey("i1"), Quantity: 3, Adjustment: &adj,
		},
		Name: "B",
	}}
	if n := countReplanShortNowStatus(items); n != 1 {
		t.Fatalf("shortNow %d want 1", n)
	}
}
