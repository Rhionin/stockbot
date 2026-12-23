package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/trip"
)

// --- T4 touched line (HTTP) ---

// TestReplanTripAdvanceClearsOldChanges — ledger reset advances trip and writes new_trip boundary.
func TestReplanTripAdvanceClearsOldChanges(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	registerOpenAndKroger(env)
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq)
		VALUES (?, 'item:item-571-a', 'added', 'taken_out', '2026-01-01T00:00:00Z', 0)`, hid)
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq)
		VALUES (?, 'item:item-571-b', 'taken_off', 'put_away', '2026-01-01T00:00:00Z', 0)`, hid)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-c", "C", "item-571-c")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, ?, 'item-571-c', 1)`, hid, hid)
	exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
	// not exposed by any endpoint: trip_seq, changes from earlier trips and boundary rows for lines that are not on the list
	var seq int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&seq); err != nil {
		t.Fatal(err)
	}
	if seq < 1 {
		t.Fatalf("trip_seq %d", seq)
	}
	var stale int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ? AND trip_seq < ?`, hid, seq).Scan(&stale); err != nil {
		t.Fatal(err)
	}
	if stale != 0 {
		t.Fatalf("stale changes %d", stale)
	}
	var cCause string
	err := env.DB.QueryRow(`SELECT cause FROM list_line_changes WHERE household_id = ? AND line_key = ?`,
		hid, "item:item-571-c").Scan(&cCause)
	if err != nil {
		t.Fatalf("expected new_trip row for item-571-c: %v", err)
	}
	if cCause != "new_trip" {
		t.Fatalf("cause %q", cCause)
	}
}

// TestReplanNewTripBoundaryAfterHTTPRemove — Remove sets removed_at; ledger reset still writes new_trip and clears skip.
func TestReplanNewTripBoundaryAfterHTTPRemove(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	const itemID = "item-571-remove-boundary"
	registerOpenAndKroger(env)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-remove-boundary", "Remove boundary", itemID)
	beginUsing(t, env.DB, time.Now())
	setSupplyQuantity(t, env.DB, "prod-571-remove-boundary", 4)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	autoRow := listRowViaAPI(t, handler, itemID)
	if autoRow == nil {
		t.Fatal("fill should stage auto line")
	}
	lineID, _ := autoRow["id"].(string)
	exchangeJSON(t, handler, http.MethodDelete, "/api/shopping-list/items/"+lineID, ``, http.StatusOK)
	// not exposed by any endpoint: staged_cart_skips and the boundary row for a removed line
	var removedAt sql.NullString
	if err := env.DB.QueryRow(`SELECT removed_at FROM staged_cart_skips WHERE household_id = ? AND item_id = ?`, hid, itemID).Scan(&removedAt); err != nil {
		t.Fatalf("expected remove skip row: %v", err)
	}
	if !removedAt.Valid || removedAt.String == "" {
		t.Fatalf("Remove HTTP must set removed_at, got %v", removedAt)
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
	var skipCount int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM staged_cart_skips WHERE household_id = ? AND item_id = ?`, hid, itemID).Scan(&skipCount); err != nil {
		t.Fatal(err)
	}
	if skipCount != 0 {
		t.Fatalf("expired remove skip should clear after new cart, count %d", skipCount)
	}
	var effect, cause string
	var fromQty, toQty sql.NullInt64
	err := env.DB.QueryRow(`SELECT effect, cause, from_qty, to_qty FROM list_line_changes WHERE household_id = ? AND line_key = ?`,
		hid, shopping.ItemLineKey(itemID)).Scan(&effect, &cause, &fromQty, &toQty)
	if err != nil {
		t.Fatalf("expected new_trip boundary row: %v", err)
	}
	if effect != "added" || cause != "new_trip" {
		t.Fatalf("boundary row effect=%q cause=%q", effect, cause)
	}
	if fromQty.Valid || toQty.Valid {
		t.Fatalf("new_trip added must omit qty, from %v to %v", fromQty, toQty)
	}
}

// TestReplanPutAwayTripAdvanceClearsOldChanges — put_away: mass stock-in close advances trip in one txn.
func TestReplanPutAwayTripAdvanceClearsOldChanges(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq)
		VALUES (?, 'item:item-571-pa-a', 'added', 'taken_out', '2026-01-01T00:00:00Z', 0)`, hid)
	mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, ?, 'item-571-pa-c', 1)`, hid, hid)
	base := time.Date(2026, 1, 10, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		at := base.Add(time.Duration(i) * time.Minute).Format(time.RFC3339Nano)
		pid := fmt.Sprintf("prod-pa-%d", i)
		item := fmt.Sprintf("item-pa-%d", i)
		mustExecTest(t, env.DB, `INSERT INTO products (id, name, category) VALUES (?, ?, 't')`, pid, pid)
		mustExecTest(t, env.DB, `INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`, item, hid, hid, pid)
		mustExecTest(t, env.DB, `INSERT INTO stock_moves (id, household_id, item_id, product_id, direction, quantity, at, source, tracked, created_at)
			VALUES (?, ?, ?, ?, 'in', 1, ?, 'scan', 1, ?)`, fmt.Sprintf("mv-pa-%d", i), hid, item, pid, at, at)
	}
	tx, err := env.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	closeAt := base.Add(9 * time.Minute)
	if err := env.Trips.MaybeCloseMassStockIn(context.Background(), scope, tx, closeAt); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	// not exposed by any endpoint: trip_seq, changes from earlier trips and boundary rows for lines that are not on the list
	var seq int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&seq); err != nil {
		t.Fatal(err)
	}
	if seq < 1 {
		t.Fatalf("trip_seq %d", seq)
	}
	var stale int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ? AND trip_seq < ?`, hid, seq).Scan(&stale); err != nil {
		t.Fatal(err)
	}
	if stale != 0 {
		t.Fatalf("stale changes %d", stale)
	}
	var cCause string
	err = env.DB.QueryRow(`SELECT cause FROM list_line_changes WHERE household_id = ? AND line_key = ?`,
		hid, "item:item-571-pa-c").Scan(&cCause)
	if err != nil {
		t.Fatalf("expected new_trip row: %v", err)
	}
	if cCause != "new_trip" {
		t.Fatalf("cause %q", cCause)
	}
	_ = handler
}

// TestReplanTripAdvanceFaultRollback — ledger reset faults after stale delete; txn rolls back.
func TestReplanTripAdvanceFaultRollback(t *testing.T) {
	testReplanTripFaultRollback(t, false)
}

// TestReplanPutAwayTripAdvanceFaultRollback — put_away: mass close faults like new_cart.
func TestReplanPutAwayTripAdvanceFaultRollback(t *testing.T) {
	testReplanTripFaultRollback(t, true)
}

func testReplanTripFaultRollback(t *testing.T, putAway bool) {
	t.Helper()
	plannerEntered := make(chan struct{}, 1)
	releasePlanner := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releasePlanner) }) }
	planner := func(context.Context, string, int, *sql.Tx) ([]trip.BoundaryChange, error) {
		select {
		case plannerEntered <- struct{}{}:
		default:
		}
		<-releasePlanner
		return nil, errors.New("injected fault after trip_seq delete")
	}
	handler, env := setupTestWithContributor(t, nil, WithTripPlanner(planner))
	registerOpenAndKroger(env)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	const purchItem = "item-571-purch-t19"
	const purchLine = "line-t19-purchased"
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq)
		VALUES (?, 'item:item-571-a', 'added', 'taken_out', '2026-01-01T00:00:00Z', 0),
		(?, 'item:item-571-b', 'taken_off', 'put_away', '2026-01-01T00:00:00Z', 0)`, hid, hid)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-p19", "P19", purchItem)
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, purchased_at, created_at)
		VALUES (?, ?, ?, ?, 2, 'auto', '2026-02-01T00:00:00Z', datetime('now'))`, purchLine, hid, hid, purchItem)
	mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, ?, 'item-571-c', 1)`, hid, hid)
	purchBefore := statusItemRowViaAPI(t, handler, purchItem)
	if purchBefore == nil {
		t.Fatal("purchased line missing before the fault")
	}
	// not exposed by any endpoint: list_line_changes count and trip_seq
	var changesBefore int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesBefore); err != nil {
		t.Fatal(err)
	}
	var tripBefore int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripBefore); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(release)
	stopReads := make(chan struct{})
	readsDone := make(chan struct{})
	// The reads log through the default logger and report their 500s to
	// Sentry, both of which a later test may point at its own recorder, so
	// the test must not end while they are still running.
	t.Cleanup(func() {
		close(stopReads)
		release()
		<-readsDone
	})
	go func() {
		defer close(readsDone)
		select {
		case <-plannerEntered:
		case <-stopReads:
			return
		}
		listDone := make(chan struct{})
		sumDone := make(chan struct{})
		go func() {
			defer close(listDone)
			req := httptest.NewRequest(http.MethodGet, "/api/shopping-list?status=1", nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
		}()
		go func() {
			defer close(sumDone)
			req := httptest.NewRequest(http.MethodGet, "/api/shopping-list/summary", nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
		}()
		// WHY: no hook reports that a request is blocked on the held write; the pause lets both reads reach the lock before release.
		time.Sleep(50 * time.Millisecond)
		release()
		<-listDone
		<-sumDone
	}()
	if putAway {
		base := time.Date(2026, 1, 10, 10, 0, 0, 0, time.UTC)
		for i := 0; i < 5; i++ {
			at := base.Add(time.Duration(i) * time.Minute).Format(time.RFC3339Nano)
			pid := fmt.Sprintf("prod-pa-t19-%d", i)
			item := fmt.Sprintf("item-pa-t19-%d", i)
			mustExecTest(t, env.DB, `INSERT INTO products (id, name, category) VALUES (?, ?, 't')`, pid, pid)
			mustExecTest(t, env.DB, `INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`, item, hid, hid, pid)
			mustExecTest(t, env.DB, `INSERT INTO stock_moves (id, household_id, item_id, product_id, direction, quantity, at, source, tracked, created_at)
				VALUES (?, ?, ?, ?, 'in', 1, ?, 'scan', 1, ?)`, fmt.Sprintf("mv-pa-t19-%d", i), hid, item, pid, at, at)
		}
		beginUsing(t, env.DB, time.Now())
		tx, err := env.DB.BeginTx(context.Background(), nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := env.Trips.MaybeCloseMassStockIn(context.Background(), scope, tx, base.Add(9*time.Minute)); err == nil {
			t.Fatal("expected planner fault from mass stock-in close")
		}
		_ = tx.Rollback()
	} else {
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusInternalServerError)
	}
	var tripAfter int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripAfter); err != nil {
		t.Fatal(err)
	}
	if tripAfter != tripBefore {
		t.Fatalf("trip_seq %d -> %d", tripBefore, tripAfter)
	}
	var changesAfter int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesAfter); err != nil {
		t.Fatal(err)
	}
	if changesAfter != changesBefore {
		t.Fatalf("list_line_changes %d -> %d", changesBefore, changesAfter)
	}
	purchAfter := statusItemRowViaAPI(t, handler, purchItem)
	if purchAfter == nil || purchAfter["quantity"] != purchBefore["quantity"] || purchAfter["purchasedAt"] != purchBefore["purchasedAt"] {
		t.Fatalf("purchased row changed on rollback: %#v -> %#v", purchBefore, purchAfter)
	}
}
