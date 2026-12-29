package shopping_test

import (
	"context"
	"testing"

	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// seedTwoHouseholdLines gives the primary and Cedar households each one
// shopping line with a "kroger" adjustment of 4 and a saved sale.
func seedTwoHouseholdLines(t *testing.T) (deps testDeps, primary, cedar tenant.Scope) {
	t.Helper()
	deps = newTestStore(t)
	ctx := context.Background()
	insertCedarHousehold(t, deps)
	primary = scopeOf(t, deps.db)
	var err error
	cedar, err = tenant.New(cedarHouseholdID)
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range []struct {
		scope tenant.Scope
		tag   string
	}{{primary, "home"}, {cedar, "cedar"}} {
		id := h.scope.HouseholdID()
		if _, err := deps.db.Exec(`INSERT INTO products (id, name) VALUES (?, ?)`, "prod-"+h.tag, "Oats "+h.tag); err != nil {
			t.Fatal(err)
		}
		if _, err := deps.db.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`,
			"item-"+h.tag, id, "prod-"+h.tag, id); err != nil {
			t.Fatal(err)
		}
		if _, err := deps.db.Exec(`INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source) VALUES (?, ?, ?, ?, 3, 'manual')`,
			"line-"+h.tag, id, id, "item-"+h.tag); err != nil {
			t.Fatal(err)
		}
		if err := deps.shopping.SetAdjustment(ctx, h.scope, "line-"+h.tag, "kroger", 4); err != nil {
			t.Fatal(err)
		}
		if err := deps.shopping.SaveDeal(ctx, h.scope, shopping.Deal{ItemID: "item-" + h.tag, Label: "2 for $5"}); err != nil {
			t.Fatal(err)
		}
	}
	return deps, primary, cedar
}

func requireAdjustment(t *testing.T, deps testDeps, scope tenant.Scope, line string, want int) {
	t.Helper()
	adj, err := deps.shopping.GetAdjustment(context.Background(), scope, line, "kroger")
	if err != nil {
		t.Fatal(err)
	}
	if adj == nil || adj.Quantity != want {
		t.Fatalf("adjustment on %s = %+v, want quantity %d", line, adj, want)
	}
}

func TestAdjustmentsStayInTheirHousehold(t *testing.T) {
	ctx := context.Background()

	t.Run("get", func(t *testing.T) {
		deps, primary, cedar := seedTwoHouseholdLines(t)
		adj, err := deps.shopping.GetAdjustment(ctx, primary, "line-cedar", "kroger")
		if err != nil || adj != nil {
			t.Fatalf("household A read Cedar's adjustment: %+v err %v", adj, err)
		}
		requireAdjustment(t, deps, primary, "line-home", 4)
		requireAdjustment(t, deps, cedar, "line-cedar", 4)
	})

	t.Run("remove", func(t *testing.T) {
		deps, primary, cedar := seedTwoHouseholdLines(t)
		if err := deps.shopping.RemoveAdjustment(ctx, primary, "line-cedar", "kroger"); err != nil {
			t.Fatal(err)
		}
		requireAdjustment(t, deps, cedar, "line-cedar", 4)
		if err := deps.shopping.RemoveAdjustment(ctx, primary, "line-home", "kroger"); err != nil {
			t.Fatal(err)
		}
		if adj, err := deps.shopping.GetAdjustment(ctx, primary, "line-home", "kroger"); err != nil || adj != nil {
			t.Fatalf("own adjustment survived remove: %+v err %v", adj, err)
		}
	})

	t.Run("clear in transaction", func(t *testing.T) {
		deps, primary, cedar := seedTwoHouseholdLines(t)
		clear := func(line string) {
			tx, err := deps.db.BeginTx(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			if err := deps.shopping.ClearAdjustmentTx(ctx, primary, tx, line, "kroger"); err != nil {
				t.Fatal(err)
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
		}
		clear("line-cedar")
		requireAdjustment(t, deps, cedar, "line-cedar", 4)
		clear("line-home")
		if adj, err := deps.shopping.GetAdjustment(ctx, primary, "line-home", "kroger"); err != nil || adj != nil {
			t.Fatalf("own adjustment survived clear: %+v err %v", adj, err)
		}
	})
}

func TestDeleteDealStaysInHousehold(t *testing.T) {
	ctx := context.Background()
	deps, primary, cedar := seedTwoHouseholdLines(t)
	if err := deps.shopping.DeleteDeal(ctx, primary, "item-cedar"); err != nil {
		t.Fatal(err)
	}
	cedarDeals, err := deps.shopping.ListDeals(ctx, cedar)
	if err != nil || len(cedarDeals) != 1 || cedarDeals[0].ItemID != "item-cedar" || cedarDeals[0].Label != "2 for $5" {
		t.Fatalf("Cedar's sale after A's delete: %+v err %v", cedarDeals, err)
	}
	if err := deps.shopping.DeleteDeal(ctx, primary, "item-home"); err != nil {
		t.Fatal(err)
	}
	homeDeals, err := deps.shopping.ListDeals(ctx, primary)
	if err != nil || len(homeDeals) != 0 {
		t.Fatalf("own sale survived delete: %+v err %v", homeDeals, err)
	}
}
