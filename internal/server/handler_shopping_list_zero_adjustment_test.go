package server

import (
	"context"
	"database/sql"
	"encoding/json"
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

// TestReplanZeroAdjustmentAdvanceFaultRollback — AC8 #12: SetFaultAfterAdvanceSeq on ledger reset rolls back lapsed-zero work.
func TestReplanZeroAdjustmentAdvanceFaultRollback(t *testing.T) {
	testReplanZeroAdjustmentAdvanceFaultRollback(t)
}

func testReplanZeroAdjustmentAdvanceFaultRollback(t *testing.T) {
	t.Helper()
	handler, env := setupTestWithDB(t)
	registerOpenAndKroger(env)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	const itemID = "item-679-zfault"
	const lineID = "line-679-zfault"
	const lineKey = "item:" + itemID
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-679-zfault", "ZFault", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	mustExecTest(t, env.DB, `UPDATE shopping_list_items SET id = ? WHERE household_id = ? AND item_id = ?`,
		lineID, hid, itemID)
	exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+lineID+"/adjustment?provider=kroger",
		`{"adjustment":0}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
	exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+lineID+"/adjustment?provider=kroger",
		`{"adjustment":0}`, http.StatusOK)

	var tripBefore int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripBefore); err != nil {
		t.Fatal(err)
	}
	var changesBefore int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesBefore); err != nil {
		t.Fatal(err)
	}
	var adjBefore int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_entry_adjustments WHERE household_id = ? AND entry_id = ?`,
		hid, lineID).Scan(&adjBefore); err != nil {
		t.Fatal(err)
	}
	if adjBefore != 1 {
		t.Fatalf("adjustment rows before fault %d want 1", adjBefore)
	}
	adjSnap, err := snapshotZeroAdjustmentRow(t, env.DB, hid, lineID)
	if err != nil {
		t.Fatal(err)
	}

	faultEntered := make(chan struct{}, 1)
	releaseFault := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseFault) }) }
	restore := trip.SetFaultAfterAdvanceSeqForTest(func() error {
		select {
		case faultEntered <- struct{}{}:
		default:
		}
		<-releaseFault
		return errors.New("injected fault after advance seq (679)")
	})
	t.Cleanup(func() {
		restore()
		release()
	})

	observerDone := make(chan error, 1)
	go func() {
		var obsErr error
		defer func() { observerDone <- obsErr }()
		<-faultEntered
		listDone := make(chan struct{})
		sumDone := make(chan struct{})
		var listErr error
		go func() {
			defer close(listDone)
			req := httptest.NewRequest(http.MethodGet, "/api/shopping-list?status=1&provider=kroger", nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				listErr = fmt.Errorf("observer list status %d", rec.Code)
				return
			}
			var doc struct {
				Items   []map[string]any `json:"items"`
				OffList []map[string]any `json:"offList"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
				listErr = err
				return
			}
			for _, row := range doc.Items {
				if row["lineKey"] == lineKey {
					listErr = fmt.Errorf("observer saw zero line still in items")
					return
				}
			}
			var sawZero bool
			for _, row := range doc.OffList {
				if row["id"] == lineKey && row["offListReason"] == "zero_for_trip" {
					sawZero = true
					break
				}
			}
			if !sawZero {
				listErr = fmt.Errorf("observer offList missing zero_for_trip for %s", lineKey)
			}
		}()
		go func() {
			defer close(sumDone)
			req := httptest.NewRequest(http.MethodGet, "/api/shopping-list/summary", nil)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
		}()
		time.Sleep(50 * time.Millisecond)
		release()
		<-listDone
		<-sumDone
		obsErr = listErr
	}()

	exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusInternalServerError)
	if err := <-observerDone; err != nil {
		t.Fatal(err)
	}

	var tripAfter int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripAfter); err != nil {
		t.Fatal(err)
	}
	if tripAfter != tripBefore {
		t.Fatalf("trip_seq %d -> %d after rollback", tripBefore, tripAfter)
	}
	var changesAfter int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesAfter); err != nil {
		t.Fatal(err)
	}
	if changesAfter != changesBefore {
		t.Fatalf("list_line_changes %d -> %d", changesBefore, changesAfter)
	}
	var adjAfter int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_entry_adjustments WHERE household_id = ? AND entry_id = ?`,
		hid, lineID).Scan(&adjAfter); err != nil {
		t.Fatal(err)
	}
	if adjAfter != adjBefore {
		t.Fatalf("lapsed zero adjustment deleted on failed advance: %d -> %d", adjBefore, adjAfter)
	}
	adjAfterSnap, err := snapshotZeroAdjustmentRow(t, env.DB, hid, lineID)
	if err != nil {
		t.Fatal(err)
	}
	if adjAfterSnap != adjSnap {
		t.Fatalf("adjustment row changed on rollback: before %q after %q", adjSnap, adjAfterSnap)
	}
	var nextTripAfter int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ? AND trip_seq = ? AND line_key = ? AND cause = 'new_trip'`,
		hid, tripBefore+1, lineKey).Scan(&nextTripAfter); err != nil {
		t.Fatal(err)
	}
	if nextTripAfter != 0 {
		t.Fatalf("wrote new_trip boundary for zero line on rolled-back advance")
	}
}

type zeroAdjSnapshot string

func snapshotZeroAdjustmentRow(t *testing.T, db *sql.DB, householdID, entryID string) (zeroAdjSnapshot, error) {
	t.Helper()
	var qty int
	var provider string
	var expires sql.NullInt64
	var actor sql.NullString
	var setAt sql.NullString
	err := db.QueryRow(`
		SELECT quantity, provider_id, expires_trip, actor_user_id, set_at
		FROM shopping_list_entry_adjustments WHERE household_id = ? AND entry_id = ?`,
		householdID, entryID).Scan(&qty, &provider, &expires, &actor, &setAt)
	if err != nil {
		return "", err
	}
	return zeroAdjSnapshot(fmt.Sprintf("q=%d prov=%s exp=%v actor=%v set=%v", qty, provider, expires, actor, setAt)), nil
}

// TestActiveZeroAdjustmentAfterTripAdvanceStaysInItemsHTTP — spec §12 test 9 GET contract.
func TestActiveZeroAdjustmentAfterTripAdvanceStaysInItemsHTTP(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerOpenAndKroger(env)
	const itemID = "item-http9"
	const lineID = "line-http9"
	const lineKey = "item:" + itemID
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-http9", "Http9", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	mustExecTest(t, env.DB, `UPDATE shopping_list_items SET id = ? WHERE household_id = ? AND item_id = ?`,
		lineID, primaryScope(t, env.DB).HouseholdID(), itemID)
	exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+lineID+"/adjustment?provider=kroger",
		`{"adjustment":0}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
	var doc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	var inItems bool
	for _, row := range doc.Items {
		if row["lineKey"] == lineKey {
			inItems = true
			lc, ok := row["lastChange"].(map[string]any)
			if !ok {
				t.Fatalf("missing lastChange %#v", row)
			}
			if lc["effect"] != "added" || lc["cause"] != "new_trip" {
				t.Fatalf("lastChange %#v", lc)
			}
		}
		if row["lineKey"] == lineKey && row["offListReason"] != nil {
			t.Fatalf("item should not carry offListReason")
		}
	}
	if !inItems {
		t.Fatal("line not in items after lapse")
	}
	for _, row := range doc.OffList {
		if row["id"] == lineKey {
			t.Fatalf("line still in offList: %#v", row)
		}
	}
}

// TestLegacyZeroAdjustmentReadsNullForTripHTTP — spec §12 test 7 GET legacy nulls.
func TestLegacyZeroAdjustmentReadsNullForTripHTTP(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerProductionShapeKroger(env)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	const itemID = "item-leg-http"
	const lineID = "line-leg-http"
	lineKey := shopping.ItemLineKey(itemID)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-leg-http", "Legacy", itemID)
	beginUsing(t, env.DB, time.Now())
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
		VALUES (?, ?, ?, ?, 1, 'auto', datetime('now'))`, lineID, hid, hid, itemID)
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_entry_adjustments (household_id, entry_id, provider_id, quantity)
		VALUES (?, ?, 'kroger', 0)`, hid, lineID)
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
	var doc struct {
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	var row map[string]any
	for _, r := range doc.OffList {
		if r["id"] == lineKey {
			row = r
			break
		}
	}
	if row == nil {
		t.Fatal("missing legacy offList row")
	}
	if row["offListReason"] != "zero_for_trip" {
		t.Fatalf("reason %#v", row["offListReason"])
	}
	zft, ok := row["zeroForTrip"].(map[string]any)
	if !ok {
		t.Fatal("zeroForTrip missing")
	}
	for _, key := range []string{"actorUserId", "actorDisplayName", "setAt"} {
		v, exists := zft[key]
		if !exists {
			t.Fatalf("zeroForTrip missing key %q", key)
		}
		if v != nil {
			t.Fatalf("legacy %q = %#v want null", key, v)
		}
	}
}

// TestZeroAdjustmentMassStockInFaultRollback — spec §12 test 12 put_away trigger.
func TestZeroAdjustmentMassStockInFaultRollback(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerOpenAndKroger(env)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	const itemID = "item-fault-pa"
	const lineID = "line-fault-pa"
	const lineKey = "item:" + itemID
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-fault-pa", "FaultPA", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	mustExecTest(t, env.DB, `UPDATE shopping_list_items SET id = ? WHERE household_id = ? AND item_id = ?`,
		lineID, hid, itemID)
	exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+lineID+"/adjustment?provider=kroger",
		`{"adjustment":0}`, http.StatusOK)
	base := time.Date(2026, 1, 10, 10, 0, 0, 0, time.UTC)
	mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip, removed_at)
		VALUES (?, ?, 'item-pa-skip', 9, ?)`, hid, hid, base.Add(20*time.Minute).Format(time.RFC3339Nano))
	var tripBefore, adjBefore, changesBefore int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripBefore); err != nil {
		t.Fatal(err)
	}
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_entry_adjustments WHERE entry_id = ?`, lineID).Scan(&adjBefore); err != nil {
		t.Fatal(err)
	}
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesBefore); err != nil {
		t.Fatal(err)
	}
	adjSnap := snapshotAdjustmentRow(t, env.DB, hid, lineID)

	restore := trip.SetFaultAfterAdvanceSeqForTest(func() error {
		return errors.New("injected fault after advance seq (put_away)")
	})
	t.Cleanup(restore)

	for i := 0; i < 5; i++ {
		at := base.Add(time.Duration(i) * time.Minute).Format(time.RFC3339Nano)
		pid := fmt.Sprintf("prod-pa-f-%d", i)
		item := fmt.Sprintf("item-pa-f-%d", i)
		mustExecTest(t, env.DB, `INSERT INTO products (id, name, category) VALUES (?, ?, 't')`, pid, pid)
		mustExecTest(t, env.DB, `INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`, item, hid, hid, pid)
		mustExecTest(t, env.DB, `INSERT INTO stock_moves (id, household_id, item_id, product_id, direction, quantity, at, source, tracked, created_at)
			VALUES (?, ?, ?, ?, 'in', 1, ?, 'scan', 1, ?)`, fmt.Sprintf("mv-pa-f-%d", i), hid, item, pid, at, at)
	}
	tx, err := env.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	closeAt := base.Add(9 * time.Minute)
	if err := env.Trips.MaybeCloseMassStockIn(context.Background(), scope, tx, closeAt); err == nil {
		t.Fatal("expected fault from mass stock-in")
	}
	_ = tx.Rollback()

	var tripAfter, adjAfter, changesAfter int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripAfter); err != nil {
		t.Fatal(err)
	}
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_entry_adjustments WHERE entry_id = ?`, lineID).Scan(&adjAfter); err != nil {
		t.Fatal(err)
	}
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, hid).Scan(&changesAfter); err != nil {
		t.Fatal(err)
	}
	if tripAfter != tripBefore || adjAfter != adjBefore || changesAfter != changesBefore {
		t.Fatalf("rollback trip %d->%d adj %d->%d changes %d->%d", tripBefore, tripAfter, adjBefore, adjAfter, changesBefore, changesAfter)
	}
	if snapshotAdjustmentRow(t, env.DB, hid, lineID) != adjSnap {
		t.Fatal("adjustment row changed on fault rollback")
	}
}

func snapshotAdjustmentRow(t *testing.T, db *sql.DB, hid, lineID string) string {
	t.Helper()
	var qty int
	var exp sql.NullInt64
	var actor, setAt sql.NullString
	if err := db.QueryRow(`SELECT quantity, expires_trip, actor_user_id, set_at FROM shopping_list_entry_adjustments
		WHERE household_id = ? AND entry_id = ?`, hid, lineID).Scan(&qty, &exp, &actor, &setAt); err != nil {
		return ""
	}
	return fmt.Sprintf("q=%d exp=%v actor=%v set=%v", qty, exp, actor, setAt)
}
