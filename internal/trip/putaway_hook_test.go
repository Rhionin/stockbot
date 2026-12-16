package trip_test

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
)

func putAwayFixture(t *testing.T, products int) (*sql.DB, tenant.Scope, time.Time) {
	t.Helper()
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := app.RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	scope, err := auth.PrimaryScope(context.Background(), conn)
	if err != nil {
		t.Fatal(err)
	}
	hh := scope.HouseholdID()
	base := time.Date(2026, 5, 2, 10, 0, 0, 0, time.UTC)
	for i := 0; i < products; i++ {
		at := base.Add(time.Duration(i) * time.Minute).Format(time.RFC3339Nano)
		pid := fmt.Sprintf("hook-%d", i)
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`INSERT INTO products (id, name, category) VALUES (?, ?, 't')`, []any{pid, pid}},
			{`INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`, []any{"item-" + pid, hh, hh, pid}},
			{`INSERT INTO stock_moves (id, household_id, item_id, product_id, direction, quantity, at, source, tracked, created_at)
			  VALUES (?, ?, ?, ?, 'in', 1, ?, 'scan', 1, ?)`, []any{"mv-" + pid, hh, "item-" + pid, pid, at, at}},
		} {
			if _, err := conn.Exec(q.sql, q.args...); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := conn.Exec(`INSERT INTO fulfillment_ledger (household_id, provider_id, item_id, requested_quantity, ledger_boundary)
		VALUES (?, 'kroger', 'item-hook-0', 3, ?)`, hh, base.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	return conn, scope, base
}

func installLedgerReset(t *testing.T, conn *sql.DB) {
	t.Helper()
	t.Cleanup(func() { trip.SetPutAwayHook(nil) })
	trip.SetPutAwayHook(func(ctx context.Context, scope tenant.Scope, tx *sql.Tx, now time.Time) error {
		return cart.NewLedger(conn).ResetAllProvidersTx(ctx, scope, tx, cart.RestartPutAway, now)
	})
}

func maintain(t *testing.T, conn *sql.DB, scope tenant.Scope, now time.Time) {
	t.Helper()
	tx, err := conn.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if err := trip.MaintainSkips(context.Background(), scope, tx, now); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func ledgerQty(t *testing.T, conn *sql.DB) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(`SELECT requested_quantity FROM fulfillment_ledger WHERE item_id = 'item-hook-0'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestPutAwayClusterResetsLedger(t *testing.T) {
	conn, scope, base := putAwayFixture(t, 5)
	installLedgerReset(t, conn)
	maintain(t, conn, scope, base.Add(30*time.Minute))
	if got := ledgerQty(t, conn); got != 0 {
		t.Fatalf("ledger should be reset after put-away, got %d", got)
	}
	var reason string
	if err := conn.QueryRow(`SELECT restart_reason FROM provider_cart_state WHERE provider_id = 'kroger'`).Scan(&reason); err != nil || reason != cart.RestartPutAway {
		t.Fatalf("restart reason %q err %v", reason, err)
	}
}

func TestSmallBurstLeavesLedger(t *testing.T) {
	conn, scope, base := putAwayFixture(t, 4)
	installLedgerReset(t, conn)
	maintain(t, conn, scope, base.Add(30*time.Minute))
	if got := ledgerQty(t, conn); got != 3 {
		t.Fatalf("ledger must keep its sent count below the cluster minimum, got %d", got)
	}
}

func TestPutAwayResetsLedgerEvenWhenTripDoesNotAdvance(t *testing.T) {
	conn, scope, base := putAwayFixture(t, 5)
	installLedgerReset(t, conn)
	// A trip closed with no activity since makes the cluster skip the advance.
	if _, err := conn.Exec(`UPDATE households SET trip_closed_at = ?, trip_closed_cause = 'new_cart' WHERE id = ?`,
		base.Add(-time.Minute).Format(time.RFC3339Nano), scope.HouseholdID()); err != nil {
		t.Fatal(err)
	}
	maintain(t, conn, scope, base.Add(30*time.Minute))
	var seq int
	if err := conn.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&seq); err != nil {
		t.Fatal(err)
	}
	if seq != 0 {
		t.Fatalf("trip should not have advanced, seq %d", seq)
	}
	if got := ledgerQty(t, conn); got != 0 {
		t.Fatalf("ledger should reset though the trip did not advance, got %d", got)
	}
}
