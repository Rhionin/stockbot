package supply_test

import (
	"context"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/supply"
)

func TestWipeClearsW1Tables(t *testing.T) {
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := app.RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	scope, err := auth.PrimaryScope(context.Background(), conn)
	if err != nil {
		t.Fatal(err)
	}
	household := scope.HouseholdID()
	rows := []struct {
		stmt string
		args []any
	}{
		{`INSERT INTO stock_in_clusters (household_id, started_at, closed_at, product_count, k_used, trip_seq) VALUES (?, 's', 'c', 5, 5, 0)`, []any{household}},
		{`INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq) VALUES (?, 'item:x', 'added', 'list_updated', '2026-01-01T00:00:00Z', 0)`, []any{household}},
		{`INSERT INTO cart_line_results (household_id, provider_id, item_id, status, attempted_at) VALUES (?, 'kroger', 'item-x', 'sent', '2026-01-01T00:00:00Z')`, []any{household}},
		{`INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, 'item:x', 0)`, []any{household}},
	}
	for _, row := range rows {
		if _, err := conn.Exec(row.stmt, row.args...); err != nil {
			t.Fatal(err)
		}
	}
	svc := supply.Open(conn)
	if err := svc.Wipe(context.Background(), scope, supply.WipePhrase); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"stock_in_clusters", "list_line_changes", "cart_line_results", "attention_marks"} {
		var n int
		if err := conn.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE household_id = ?`, household).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("%s still has %d rows", table, n)
		}
	}
}

func TestWipeLeavesAnotherHouseholdsHistoryAlone(t *testing.T) {
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := app.RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	primary, err := auth.PrimaryScope(ctx, conn)
	if err != nil {
		t.Fatal(err)
	}
	const cedar = "0190bbbb-cccc-7000-8000-0000000000e6"
	if _, err := conn.Exec(`INSERT INTO households (id, name, restock_mode, created_at, channel_key, is_primary, legacy_user_id)
		VALUES (?, 'Household Cedar', '', '2026-01-15T12:00:00Z', '0123456789abcdef0123456789abcdee', 0, '')`, cedar); err != nil {
		t.Fatal(err)
	}
	inserts := []string{
		`INSERT INTO shopping_list_entry_adjustments (household_id, entry_id, provider_id, quantity, expires_trip) VALUES (?, 'line-' || ?, 'kroger', 2, NULL)`,
		`INSERT INTO staged_cart_skips (household_id, user_id, item_id) VALUES (?, 'user-' || ?, 'item-x')`,
		`INSERT INTO stock_in_events (household_id, id, product_id, at) VALUES (?, 1, 'prod-x', '2026-01-01T00:00:00Z')`,
		`INSERT INTO stock_in_clusters (household_id, started_at, closed_at, product_count, k_used, trip_seq) VALUES (?, 's', 'c', 5, 5, 0)`,
		`INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq) VALUES (?, 'item:x', 'added', 'list_updated', '2026-01-01T00:00:00Z', 0)`,
		`INSERT INTO cart_line_results (household_id, provider_id, item_id, status, attempted_at) VALUES (?, 'kroger', 'item-x', 'sent', '2026-01-01T00:00:00Z')`,
		`INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, 'item:x', 0)`,
		`INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id) VALUES (?, 'item-x', 'prod-x', 'in', 1, '2026-01-01T00:00:00Z', 'manual', ?)`,
	}
	tables := []string{"shopping_list_entry_adjustments", "staged_cart_skips", "stock_in_events", "stock_in_clusters", "list_line_changes", "cart_line_results", "attention_marks", "stock_moves"}
	for _, h := range []string{primary.HouseholdID(), cedar} {
		for _, stmt := range inserts {
			args := make([]any, strings.Count(stmt, "?"))
			for i := range args {
				args[i] = h
			}
			if strings.Contains(stmt, "INTO stock_moves") {
				args = []any{"move-" + h, h}
			}
			if _, err := conn.Exec(stmt, args...); err != nil {
				t.Fatalf("%s: %v", stmt, err)
			}
		}
	}
	if err := supply.Open(conn).Wipe(ctx, primary, supply.WipePhrase); err != nil {
		t.Fatal(err)
	}
	for _, table := range tables {
		count := func(h string) int {
			var n int
			if err := conn.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE household_id = ?`, h).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		if n := count(primary.HouseholdID()); n != 0 {
			t.Errorf("%s: wiped household still has %d rows", table, n)
		}
		if n := count(cedar); n != 1 {
			t.Errorf("%s: other household has %d rows, want 1", table, n)
		}
	}
}
