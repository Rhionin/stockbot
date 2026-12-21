package consumption_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/consumption"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type storedEvent struct {
	itemID      string
	scanEntryID sql.NullString
	stockMoveID sql.NullString
}

func readEvent(t *testing.T, conn *sql.DB, id string) (storedEvent, bool) {
	t.Helper()
	var e storedEvent
	err := conn.QueryRow(`SELECT item_id, scan_entry_id, stock_move_id FROM consumption_events WHERE id = ?`, id).
		Scan(&e.itemID, &e.scanEntryID, &e.stockMoveID)
	if errors.Is(err, sql.ErrNoRows) {
		return e, false
	}
	if err != nil {
		t.Fatal(err)
	}
	return e, true
}

func countEvents(t *testing.T, conn *sql.DB, householdID string) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM consumption_events WHERE household_id = ?`, householdID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func addStockMove(t *testing.T, conn *sql.DB, scope tenant.Scope, id, itemID, productID string) {
	t.Helper()
	if _, err := conn.Exec(`INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id)
		VALUES (?, ?, ?, 'out', 1, ?, 'manual', ?)`, id, itemID, productID, time.Now(), scope.HouseholdID()); err != nil {
		t.Fatal(err)
	}
}

func TestInsertTxStoresOptionalLinks(t *testing.T) {
	_, conn := newTestConsumptionLog(t)
	ctx := context.Background()
	scope := primaryScope(t, conn)
	itemID := createTestItem(t, conn, ctx, scope, "prod-w1", "Write oats")
	addStockMove(t, conn, scope, "move-1", itemID, "prod-w1")
	if _, err := conn.Exec(`INSERT INTO scan_entries (id, user_id, household_id, barcode, scanned_at, status)
		VALUES ('scan-1', ?, ?, '990000000001', ?, 'pending')`, scope.HouseholdID(), scope.HouseholdID(), time.Now()); err != nil {
		t.Fatal(err)
	}
	scan, move, empty := "scan-1", "move-1", ""
	at := time.Now()

	for _, e := range []consumption.NewEvent{
		{ID: "plain", ItemID: itemID, ConsumedAt: at},
		{ID: "empty", ItemID: itemID, ConsumedAt: at, ScanEntryID: &empty, StockMoveID: &empty},
		{ID: "linked", ItemID: itemID, ConsumedAt: at, ScanEntryID: &scan, StockMoveID: &move},
	} {
		if err := consumption.InsertTx(ctx, conn, scope, e); err != nil {
			t.Fatalf("%s: %v", e.ID, err)
		}
	}
	for _, id := range []string{"plain", "empty"} {
		got, ok := readEvent(t, conn, id)
		if !ok || got.scanEntryID.Valid || got.stockMoveID.Valid {
			t.Fatalf("%s = %+v ok=%v, want NULL links", id, got, ok)
		}
	}
	got, _ := readEvent(t, conn, "linked")
	if got.scanEntryID.String != "scan-1" || got.stockMoveID.String != "move-1" || got.itemID != itemID {
		t.Fatalf("linked = %+v", got)
	}
	if err := consumption.InsertTx(ctx, conn, tenant.Scope{}, consumption.NewEvent{ID: "x"}); !errors.Is(err, tenant.ErrMissingHousehold) {
		t.Fatalf("missing household: %v", err)
	}
}

func TestSetStockMoveAndDeletes(t *testing.T) {
	_, conn := newTestConsumptionLog(t)
	ctx := context.Background()
	scope := primaryScope(t, conn)
	itemID := createTestItem(t, conn, ctx, scope, "prod-w2", "Write rice")
	addStockMove(t, conn, scope, "move-a", itemID, "prod-w2")
	addStockMove(t, conn, scope, "move-b", itemID, "prod-w2")
	at := time.Now()
	for _, id := range []string{"e1", "e2", "e3"} {
		if err := consumption.InsertTx(ctx, conn, scope, consumption.NewEvent{ID: id, ItemID: itemID, ConsumedAt: at}); err != nil {
			t.Fatal(err)
		}
	}
	for id, move := range map[string]string{"e1": "move-a", "e2": "move-a", "e3": "move-b"} {
		if err := consumption.SetStockMoveTx(ctx, conn, scope, id, move); err != nil {
			t.Fatal(err)
		}
	}
	if got, _ := readEvent(t, conn, "e3"); got.stockMoveID.String != "move-b" {
		t.Fatalf("e3 = %+v", got)
	}

	if err := consumption.DeleteTx(ctx, conn, scope, "e1"); err != nil {
		t.Fatal(err)
	}
	if _, ok := readEvent(t, conn, "e1"); ok {
		t.Fatal("e1 still stored")
	}
	if _, ok := readEvent(t, conn, "e2"); !ok {
		t.Fatal("e2 should remain")
	}

	if err := consumption.DeleteByStockMoveTx(ctx, conn, scope, "move-a"); err != nil {
		t.Fatal(err)
	}
	if _, ok := readEvent(t, conn, "e2"); ok {
		t.Fatal("e2 still stored")
	}
	if _, ok := readEvent(t, conn, "e3"); !ok {
		t.Fatal("e3 on another move should remain")
	}
}

func TestDeleteAllKeepsOtherHouseholds(t *testing.T) {
	_, conn := newTestConsumptionLog(t)
	ctx := context.Background()
	home := primaryScope(t, conn)
	itemID := createTestItem(t, conn, ctx, home, "prod-w3", "Write beans")
	const cedarID = "0190bbbb-cccc-7000-8000-0000000000e6"
	if _, err := conn.Exec(`
		INSERT INTO households (id, name, created_at, channel_key, is_primary)
		VALUES (?, 'Household Cedar', '2026-02-02T00:00:00Z', 'abcdef0123456789abcdef0123456780', 0)`, cedarID); err != nil {
		t.Fatal(err)
	}
	cedar, err := tenant.New(cedarID)
	if err != nil {
		t.Fatal(err)
	}
	at := time.Now()
	if err := consumption.InsertTx(ctx, conn, home, consumption.NewEvent{ID: "home-1", ItemID: itemID, ConsumedAt: at}); err != nil {
		t.Fatal(err)
	}
	if err := consumption.InsertTx(ctx, conn, cedar, consumption.NewEvent{ID: "cedar-1", ItemID: itemID, ConsumedAt: at}); err != nil {
		t.Fatal(err)
	}
	if err := consumption.DeleteAllTx(ctx, conn, home); err != nil {
		t.Fatal(err)
	}
	if n := countEvents(t, conn, home.HouseholdID()); n != 0 {
		t.Fatalf("home events = %d", n)
	}
	if n := countEvents(t, conn, cedarID); n != 1 {
		t.Fatalf("cedar events = %d, want 1", n)
	}
	if err := consumption.DeleteAllTx(ctx, conn, tenant.Scope{}); !errors.Is(err, tenant.ErrMissingHousehold) {
		t.Fatalf("missing household: %v", err)
	}
}
