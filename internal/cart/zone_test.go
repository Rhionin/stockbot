package cart

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func TestLedgerAdvanceMatchesTheSameInstantAcrossDST(t *testing.T) {
	loc, err := time.LoadLocation("America/Denver")
	if err != nil {
		t.Fatal(err)
	}
	later := time.Date(2026, 11, 1, 0, 30, 0, 0, loc)
	if later.Location() == time.UTC || !later.IsDST() {
		t.Fatal("fixture is not a Denver DST instant")
	}
	ctx := context.Background()
	db, scope := newLedgerItemFixture(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	ledger := NewLedger(db)
	if err := ledger.ResetForItemTx(ctx, scope, tx, "kroger", "item", later); err != nil {
		t.Fatal(err)
	}
	n, err := ledger.AdvanceTx(ctx, scope, tx, "kroger", "item", 1, later.UTC())
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("advance affected %d rows", n)
	}
}

// newLedgerItemFixture opens a migrated database holding one item, "item", in
// the primary household.
func newLedgerItemFixture(t *testing.T) (*sql.DB, tenant.Scope) {
	t.Helper()
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	scope, err := auth.PrimaryScope(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		INSERT INTO products (id, name) VALUES ('prod', 'Milk');
		INSERT INTO items (id, user_id, household_id, product_id) VALUES ('item', ?, ?, 'prod')`, scope.HouseholdID(), scope.HouseholdID()); err != nil {
		t.Fatal(err)
	}
	return db, scope
}

// A send that computed against a boundary a stock-in has since moved must not
// add its quantity to the freshly reset row.
func TestLedgerAdvanceRefusesAStaleBoundary(t *testing.T) {
	ctx := context.Background()
	db, scope := newLedgerItemFixture(t)
	ledger := NewLedger(db)
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if n, err := ledger.AdvanceTx(ctx, scope, tx, "kroger", "item", 2, t0); err != nil || n != 1 {
		t.Fatalf("seed advance: rows=%d err=%v", n, err)
	}
	if err := ledger.ResetForItemTx(ctx, scope, tx, "kroger", "item", t1); err != nil {
		t.Fatal(err)
	}

	n, err := ledger.AdvanceTx(ctx, scope, tx, "kroger", "item", 3, t0)
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("stale advance affected %d rows, want 0", n)
	}
	assertLedgerRow(t, tx, scope, 0, t1)

	if n, err := ledger.AdvanceTx(ctx, scope, tx, "kroger", "item", 3, t1); err != nil || n != 1 {
		t.Fatalf("current advance: rows=%d err=%v", n, err)
	}
	assertLedgerRow(t, tx, scope, 3, t1)
}

func assertLedgerRow(t *testing.T, tx *sql.Tx, scope tenant.Scope, wantQty int, wantBoundary time.Time) {
	t.Helper()
	var qty int
	var boundary time.Time
	if err := tx.QueryRow(`SELECT requested_quantity, ledger_boundary FROM fulfillment_ledger
		WHERE household_id = ? AND provider_id = 'kroger' AND item_id = 'item'`, scope.HouseholdID()).Scan(&qty, &boundary); err != nil {
		t.Fatal(err)
	}
	if qty != wantQty || !boundary.Equal(wantBoundary) {
		t.Fatalf("ledger row = (%d, %s), want (%d, %s)", qty, boundary, wantQty, wantBoundary)
	}
}
