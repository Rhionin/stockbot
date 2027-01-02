package supply

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func TestPlanViewReturnsLineKey(t *testing.T) {
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	scope := scopeOf(t, db)
	hid := scope.HouseholdID()
	if _, err := db.Exec(`INSERT INTO products (id, name, source) VALUES ('prod-pv', 'PV', 'external')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES ('item-pv', ?, 'prod-pv', ?)`, hid, hid); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO item_instances (id, item_id, household_id, stock_in_at) VALUES ('inst-pv', 'item-pv', ?, '2026-01-01T00:00:00Z')`, hid); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO household_settings (household_id, key, value) VALUES (?, 'using_started_at', '2026-01-01T00:00:00Z')`, hid); err != nil {
		t.Fatal(err)
	}
	svc := Open(db)
	views, err := svc.PlanView(context.Background(), scope, time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC), nil)
	if err != nil {
		t.Fatal(err)
	}
	v, ok := views["item:item-pv"]
	if !ok {
		t.Fatalf("views %#v", views)
	}
	if v.Target.Kind == "" {
		t.Fatalf("target %#v", v.Target)
	}
}

func TestPlanViewRequiresScope(t *testing.T) {
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = Open(db).PlanView(context.Background(), tenant.Scope{}, time.Now(), nil)
	if err == nil {
		t.Fatal("expected scope error")
	}
}

func TestPlanViewAmountAndMonthsTargets(t *testing.T) {
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	scope := scopeOf(t, db)
	hid := scope.HouseholdID()
	now := time.Date(2026, 6, 15, 0, 0, 0, 0, time.UTC)
	for i, spec := range []struct {
		prod, item, kind string
		val              int
	}{
		{"prod-amt", "item-amt", "amount", 5},
		{"prod-mo", "item-mo", "months", 2},
	} {
		if _, err := db.Exec(`INSERT INTO products (id, name, source) VALUES (?, 'P', 'external')`, spec.prod); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`,
			spec.item, hid, spec.prod, hid); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO item_instances (id, item_id, household_id, stock_in_at) VALUES (?, ?, ?, '2026-01-01T00:00:00Z')`,
			fmt.Sprintf("inst-%d", i), spec.item, hid); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO item_targets (household_id, item_id, kind, value) VALUES (?, ?, ?, ?)`,
			hid, spec.item, spec.kind, spec.val); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`INSERT INTO household_settings (household_id, key, value) VALUES (?, 'using_started_at', '2026-01-01T00:00:00Z')`, hid); err != nil {
		t.Fatal(err)
	}
	svc := Open(db)
	views, err := svc.PlanView(context.Background(), scope, now, map[string]int{"item-amt": 1})
	if err != nil {
		t.Fatal(err)
	}
	if v := views["item:item-amt"]; v.Target.Kind != "amount" {
		t.Fatalf("amount target %#v", v.Target)
	}
	if v := views["item:item-mo"]; v.Target.Kind != "months" {
		t.Fatalf("months target %#v", v.Target)
	}
	if views["item:item-amt"].ConsumedUnits != 1 {
		t.Fatalf("requested ledger not applied")
	}
}

// A months target's units are the stock level the planner buys up to, so the
// shopping list can show "at home + to buy = target" in item units.
func TestPlanViewMonthsTargetUnitsMatchWhatThePlanBuysUpTo(t *testing.T) {
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	scope := scopeOf(t, db)
	hid := scope.HouseholdID()
	now := time.Date(2026, 6, 15, 0, 0, 0, 0, time.UTC)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, '2026-01-01T00:00:00Z')`, hid, keyStarted)
	for _, item := range []string{"used", "new"} {
		exec(`INSERT INTO products (id, name, source) VALUES (?, 'P', 'external')`, "prod-"+item)
		exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`, "item-"+item, hid, "prod-"+item, hid)
		exec(`INSERT INTO item_instances (id, item_id, household_id, stock_in_at) VALUES (?, ?, ?, '2026-01-01T00:00:00Z')`, "inst-"+item, "item-"+item, hid)
		exec(`INSERT INTO item_targets (household_id, item_id, kind, value) VALUES (?, ?, 'months', 2)`, hid, "item-"+item)
	}
	// About one use a week since January: a pace the planner can measure.
	for i := 0; i < 20; i++ {
		at := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 7*i).Format(time.RFC3339)
		exec(`INSERT INTO consumption_events (id, household_id, item_id, consumed_at) VALUES (?, ?, 'item-used', ?)`, fmt.Sprintf("c%d", i), hid, at)
	}
	views, err := Open(db).PlanView(context.Background(), scope, now, nil)
	if err != nil {
		t.Fatal(err)
	}
	used := views["item:item-used"]
	if used.Target.Kind != "months" || used.Target.Units == nil {
		t.Fatalf("months target with a pace should carry units: %#v buy=%d rate=%v", used.Target, used.Buy, used.RatePerMonth)
	}
	if used.Buy == 0 {
		t.Fatalf("expected the plan to buy for item-used: %#v", used)
	}
	if got, want := *used.Target.Units, used.OnHand+used.Buy; got != want {
		t.Fatalf("units = %d, want on hand %d + buy %d = %d", got, used.OnHand, used.Buy, want)
	}
	if *used.Target.Units == used.Target.Par {
		t.Fatalf("units must be item units, not the household months window (%d)", used.Target.Par)
	}
	if v := views["item:item-new"]; v.Target.Kind != "months" || v.Target.Units != nil {
		t.Fatalf("months target with no measured pace should carry no units: %#v", v.Target)
	}
}
