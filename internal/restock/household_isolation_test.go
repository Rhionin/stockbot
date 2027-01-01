package restock

import (
	"context"
	"database/sql"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/tenant"
)

func householdRows(t *testing.T, db *sql.DB, household string) string {
	t.Helper()
	queries := []string{
		`SELECT id FROM items WHERE household_id = ? ORDER BY id`,
		`SELECT item_id || ':' || kind || ':' || value FROM item_targets WHERE household_id = ? ORDER BY item_id`,
		`SELECT id || ':' || name FROM categories WHERE household_id = ? ORDER BY id`,
		`SELECT item_id || '/' || category_id || ':' || COALESCE(removed_at, '') FROM item_categories WHERE household_id = ? ORDER BY item_id, category_id`,
		`SELECT category_id || ':' || kind || ':' || value FROM category_targets WHERE household_id = ? ORDER BY category_id`,
	}
	var out []string
	for _, q := range queries {
		rows, err := db.Query(q, household)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var s string
			if err := rows.Scan(&s); err != nil {
				t.Fatal(err)
			}
			out = append(out, s)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		rows.Close()
		out = append(out, "--")
	}
	return strings.Join(out, "\n")
}

type isolationFixture struct{ item, catA, catB string }

func seedIsolationFixture(t *testing.T, targets *Targets, db *sql.DB, scope tenant.Scope, tag string) isolationFixture {
	t.Helper()
	ctx := context.Background()
	hid := scope.HouseholdID()
	insertProduct(t, db, "prod-"+tag, "Oats "+tag)
	fx := isolationFixture{item: "item-" + tag}
	if _, err := db.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`, fx.item, hid, "prod-"+tag, hid); err != nil {
		t.Fatal(err)
	}
	a, err := targets.CreateCategory(ctx, scope, "Pantry "+tag)
	if err != nil {
		t.Fatal(err)
	}
	b, err := targets.CreateCategory(ctx, scope, "Snacks "+tag)
	if err != nil {
		t.Fatal(err)
	}
	fx.catA, fx.catB = a.ID, b.ID
	if err := targets.AddItemCategory(ctx, scope, fx.item, fx.catA); err != nil {
		t.Fatal(err)
	}
	if err := targets.SetItem(ctx, scope, fx.item, Target{Kind: KindMonths, Value: 2}); err != nil {
		t.Fatal(err)
	}
	if err := targets.SetCategoryTarget(ctx, scope, fx.catA, &Target{Kind: KindMonths, Value: 3}); err != nil {
		t.Fatal(err)
	}
	return fx
}

func TestRestockMutationsStayInTheirHousehold(t *testing.T) {
	targets, db := newTestTargets(t)
	ctx := context.Background()
	home := primaryScope(t, db)
	cedar := cedarScope(t, db)
	homeFx := seedIsolationFixture(t, targets, db, home, "home")
	cedarFx := seedIsolationFixture(t, targets, db, cedar, "cedar")

	homeBefore := householdRows(t, db, home.HouseholdID())
	cedarBefore := householdRows(t, db, cedar.HouseholdID())

	mustFail := map[string]error{
		"merge foreign into own":   targets.MergeCategory(ctx, home, cedarFx.catA, homeFx.catB),
		"merge own into foreign":   targets.MergeCategory(ctx, home, homeFx.catA, cedarFx.catB),
		"set foreign item target":  targets.SetItem(ctx, home, cedarFx.item, Target{Kind: KindMonths, Value: 9}),
		"add foreign item to cat":  targets.AddItemCategory(ctx, home, cedarFx.item, homeFx.catB),
		"add own item to foreign":  targets.AddItemCategory(ctx, home, homeFx.item, cedarFx.catB),
		"remove foreign item cat":  targets.RemoveItemCategory(ctx, home, cedarFx.item, cedarFx.catA),
		"set foreign cat target":   targets.SetCategoryTarget(ctx, home, cedarFx.catA, &Target{Kind: KindMonths, Value: 9}),
		"clear foreign cat target": targets.SetCategoryTarget(ctx, home, cedarFx.catA, nil),
	}
	for name, err := range mustFail {
		if err == nil {
			t.Errorf("%s: expected the household to be refused", name)
		}
	}
	// These have no existence check of their own, so the household predicate
	// on the DELETE is the only guard.
	if err := targets.ClearItem(ctx, home, cedarFx.item); err != nil {
		t.Fatal(err)
	}
	if err := DeleteItem(ctx, home, db, cedarFx.item); err != nil {
		t.Logf("delete foreign item: %v", err)
	}

	if got := householdRows(t, db, cedar.HouseholdID()); got != cedarBefore {
		t.Fatalf("household A's calls changed Cedar's data:\nbefore:\n%s\nafter:\n%s", cedarBefore, got)
	}
	if got := householdRows(t, db, home.HouseholdID()); got != homeBefore {
		t.Fatalf("household A's calls on Cedar's ids changed its own data:\nbefore:\n%s\nafter:\n%s", homeBefore, got)
	}

	// Positive control: the same calls on its own ids do change household A.
	if err := targets.ClearItem(ctx, home, homeFx.item); err != nil {
		t.Fatal(err)
	}
	if err := targets.SetCategoryTarget(ctx, home, homeFx.catA, nil); err != nil {
		t.Fatal(err)
	}
	if err := targets.MergeCategory(ctx, home, homeFx.catA, homeFx.catB); err != nil {
		t.Fatal(err)
	}
	if err := DeleteItem(ctx, home, db, homeFx.item); err != nil {
		t.Fatal(err)
	}
	after := householdRows(t, db, home.HouseholdID())
	if strings.HasPrefix(after, homeFx.item) || strings.Contains(after, "Pantry home") {
		t.Errorf("own item or merged category survived:\n%s", after)
	}
	if got := householdRows(t, db, cedar.HouseholdID()); got != cedarBefore {
		t.Fatalf("household A's own changes touched Cedar:\n%s", got)
	}
}
