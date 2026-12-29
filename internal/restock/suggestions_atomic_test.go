package restock

import (
	"context"
	"testing"
)

func countRows(t *testing.T, targets *Targets, query string) int {
	t.Helper()
	var n int
	if err := targets.db.QueryRow(query).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestSuggestionApplyAndDismissAreAllOrNothing(t *testing.T) {
	targets, db := newTestTargets(t)
	ctx := context.Background()
	scope := primaryScope(t, db)
	insertProduct(t, db, "bananas", "Bananas")
	hid := scope.HouseholdID()
	if _, err := db.Exec(`INSERT INTO items (id, user_id, household_id, product_id) VALUES ('item-bananas', ?, ?, 'bananas')`, hid, hid); err != nil {
		t.Fatal(err)
	}
	baseline := countRows(t, targets, `SELECT COUNT(*) FROM categories`)

	if err := targets.ApplySuggestions(ctx, scope, "Fresh", []string{"item-bananas", "missing-item"}); err == nil {
		t.Fatal("apply with an unknown item should fail")
	}
	if n := countRows(t, targets, `SELECT COUNT(*) FROM item_categories`); n != 0 {
		t.Fatalf("a failed apply saved %d memberships", n)
	}
	if n := countRows(t, targets, `SELECT COUNT(*) FROM categories`); n != baseline {
		t.Fatalf("a failed apply left its new category behind (%d categories, was %d)", n, baseline)
	}

	if err := targets.DismissSuggestions(ctx, scope, "Fresh", []string{"item-bananas", "missing-item"}); err == nil {
		t.Fatal("dismiss with an unknown item should fail")
	}
	if n := countRows(t, targets, `SELECT COUNT(*) FROM category_suggestion_dismissals`); n != 0 {
		t.Fatalf("a failed dismiss saved %d dismissals", n)
	}

	if err := targets.DismissSuggestions(ctx, scope, "Fresh", []string{"item-bananas"}); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, targets, `SELECT COUNT(*) FROM category_suggestion_dismissals`); n != 1 {
		t.Fatalf("dismissals = %d, want 1", n)
	}
	if err := targets.ApplySuggestions(ctx, scope, "Fresh", []string{"item-bananas"}); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, targets, `SELECT COUNT(*) FROM item_categories`); n != 1 {
		t.Fatalf("memberships = %d, want 1", n)
	}
}
