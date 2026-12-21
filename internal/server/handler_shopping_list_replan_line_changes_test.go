package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// --- T4 touched line (HTTP) ---

// TestReplanEditedLineFollowsThePlanQuantity — coalescer does not overwrite touched qty.
func TestReplanEditedLineFollowsThePlanQuantity(t *testing.T) {
	const itemID = "item-571-t4"
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, func(_ context.Context, _ tenant.Scope, _ time.Time) ([]shopping.PlannedLine, []shopping.ShelfMember, error) {
		return []shopping.PlannedLine{{ItemID: itemID, Quantity: 7}}, nil, nil
	}, shopping.NewStore(db))
	coalescer.SetDebounce(time.Millisecond)
	handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
	scope := primaryScope(t, env.DB)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t4", "T4", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":10}`, http.StatusOK)
	_ = coalescer.Drain(context.Background(), scope.HouseholdID(), 2*time.Second)
	mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE item_id = ?`, itemID)
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, touched, touched_expires_trip, created_at)
		VALUES ('line-t4', ?, ?, ?, 4, 'auto', 1, 1, datetime('now'))`, scope.HouseholdID(), scope.HouseholdID(), itemID)
	_ = coalescer.Enqueue(context.Background(), scope, shopping.CauseTakenOut, []string{shopping.ItemLineKey(itemID)}, shopping.BurstMeta{})
	_ = coalescer.Drain(context.Background(), scope.HouseholdID(), 2*time.Second)
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, row := range rows {
		if row["id"] != "line-t4" {
			continue
		}
		found = true
		if row["touched"] != true {
			t.Fatalf("touched on line-t4: %#v", row["touched"])
		}
		if q, ok := row["quantity"].(float64); !ok || int(q) != 7 {
			t.Fatalf("quantity on line-t4: %#v", row["quantity"])
		}
	}
	if !found {
		t.Fatalf("missing line-t4 in GET %s", body)
	}
}

// TestReplanFullFillWritesListUpdatedHTTP — full fill (not startup catch-up) writes list_updated.
func TestReplanFullFillWritesListUpdatedHTTP(t *testing.T) {
	TestReplanFillWritesListUpdatedHTTP(t)
}

// TestReplanFillWritesListUpdatedHTTP — full fill writes list_updated via HTTP.
func TestReplanFillWritesListUpdatedHTTP(t *testing.T) {
	handler, env := setupTestWithDB(t)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-fill-http", "Fill HTTP", "item-571-fill-http")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-fill-http", `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	lc := lastChangeViaAPI(t, handler, shopping.ItemLineKey("item-571-fill-http"))
	if lc == nil {
		t.Fatal("expected a lastChange on the filled line")
	}
	if lc["cause"] != string(shopping.CauseListUpdated) {
		t.Fatalf("cause %#v", lc["cause"])
	}
}

// TestReplanLineChangeEnumsOnGET — isolated write per effect/cause/reason; DB and GET lastChange match.
func TestReplanLineChangeEnumsOnGET(t *testing.T) {
	cases := []struct {
		name   string
		effect shopping.Effect
		reason shopping.TakenOffReason
		cause  shopping.Cause
		from   *int
		to     *int
		qty    int
	}{
		{name: "added_taken_out", effect: shopping.EffectAdded, cause: shopping.CauseTakenOut, from: intPtrReplan(0), to: intPtrReplan(2), qty: 2},
		{name: "amount_up_taken_out", effect: shopping.EffectAmountUp, cause: shopping.CauseTakenOut, from: intPtrReplan(1), to: intPtrReplan(3), qty: 3},
		{name: "amount_down_taken_out", effect: shopping.EffectAmountDown, cause: shopping.CauseTakenOut, from: intPtrReplan(4), to: intPtrReplan(2), qty: 2},
		{name: "taken_off_target_zero_put_away", effect: shopping.EffectTakenOff, reason: shopping.TakenOffOnHandMeetsPar, cause: shopping.CausePutAway, from: intPtrReplan(1), to: intPtrReplan(0), qty: 0},
		{name: "taken_off_nothing_to_replace_put_away", effect: shopping.EffectTakenOff, reason: shopping.TakenOffOnHandMeetsPar, cause: shopping.CausePutAway, from: intPtrReplan(1), to: intPtrReplan(0), qty: 0},
		{name: "added_target_changed", effect: shopping.EffectAdded, cause: shopping.CauseTargetChanged, to: intPtrReplan(1), qty: 1},
		{name: "added_group_changed", effect: shopping.EffectAdded, cause: shopping.CauseGroupChanged, to: intPtrReplan(2), qty: 2},
		{name: "added_setup_finished", effect: shopping.EffectAdded, cause: shopping.CauseSetupFinished, to: intPtrReplan(1), qty: 1},
		{name: "added_restocked_here", effect: shopping.EffectAdded, cause: shopping.CauseRestockedHere, to: intPtrReplan(1), qty: 1},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			handler, env := setupTestWithDB(t)
			scope := primaryScope(t, env.DB)
			suffix := strings.ReplaceAll(tc.name, "_", "-")
			itemID := "item-t5-" + suffix
			prodID := "prod-t5-" + suffix
			createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, tc.name, itemID)
			key := shopping.ItemLineKey(itemID)
			priorQty := 0
			if tc.from != nil {
				priorQty = *tc.from
			}
			if priorQty > 0 {
				mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
					VALUES (?, ?, ?, ?, ?, 'auto', datetime('now'))`,
					"line-"+suffix, scope.HouseholdID(), scope.HouseholdID(), itemID, priorQty)
			}
			if before := lastChangeViaAPI(t, handler, key); before != nil {
				t.Fatalf("lastChange before the write: %#v", before)
			}
			store := shopping.NewStore(env.DB)
			if err := store.ScopedSavePlannedLines(context.Background(), scope, shopping.ScopedSaveParams{
				Lines:        []shopping.PlannedLine{{ItemID: itemID, Quantity: tc.qty}},
				AffectedKeys: map[string]struct{}{key: {}},
				Cause:        tc.cause,
				Now:          time.Date(2026, 2, 10, 12, 0, 0, 0, time.UTC),
			}); err != nil {
				t.Fatal(err)
			}
			listPath := "/api/shopping-list"
			if tc.effect == shopping.EffectTakenOff {
				listPath = "/api/shopping-list?status=1"
			}
			body := exchangeJSON(t, handler, http.MethodGet, listPath, "", http.StatusOK)
			var gotLC map[string]any
			if tc.effect == shopping.EffectTakenOff {
				var doc struct {
					OffList []map[string]any `json:"offList"`
				}
				if err := json.Unmarshal(body, &doc); err != nil {
					t.Fatal(err)
				}
				for _, row := range doc.OffList {
					if row["id"] != key {
						continue
					}
					lc, ok := row["lastChange"].(map[string]any)
					if !ok {
						t.Fatalf("missing lastChange on offList %#v", row)
					}
					gotLC = lc
					break
				}
			} else {
				var rows []map[string]any
				if err := json.Unmarshal(body, &rows); err != nil {
					t.Fatal(err)
				}
				for _, row := range rows {
					if row["itemId"] != itemID {
						continue
					}
					lc, ok := row["lastChange"].(map[string]any)
					if !ok {
						t.Fatalf("missing lastChange on row %#v", row)
					}
					gotLC = lc
					break
				}
			}
			if gotLC == nil {
				t.Fatalf("item %s not in GET", itemID)
			}
			if gotLC["effect"] != string(tc.effect) || gotLC["cause"] != string(tc.cause) {
				t.Fatalf("GET lastChange %#v", gotLC)
			}
			if tc.reason != "" && gotLC["reason"] != string(tc.reason) {
				t.Fatalf("GET reason %#v", gotLC)
			}
			if tc.effect == shopping.EffectAdded {
				if _, ok := gotLC["fromQty"]; ok {
					t.Fatalf("added must omit fromQty: %#v", gotLC)
				}
				if _, ok := gotLC["toQty"]; ok {
					t.Fatalf("added must omit toQty: %#v", gotLC)
				}
			}
		})
	}
}

func intPtrReplan(n int) *int { return &n }

// TestReplanPutAwayStockInToPar — put_away: stock-in to par deletes open auto row; offList only.
func TestReplanPutAwayStockInToPar(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	const itemID = "item-t5-putaway-par"
	const prodID = "prod-t5-putaway-par"
	const barcode = "571005000001"
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, "PutAwayPar", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	if row := listRowViaAPI(t, handler, itemID); row == nil || row["quantity"] != float64(1) {
		t.Fatalf("auto line before the stock-in: %#v", row)
	}
	if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), barcode, prodID, "global", ""); err != nil {
		t.Fatal(err)
	}
	created := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"`+barcode+`","direction":"stock_in","userId":"user-1"}`, http.StatusCreated)
	var scan struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(created, &scan); err != nil {
		t.Fatal(err)
	}
	env.Refresher.Wait()
	exchangeJSON(t, handler, http.MethodPost, "/api/scans/"+scan.ID+"/commit", ``, http.StatusOK)
	env.Refresher.Wait()
	cursorBefore, err := changes.Current(context.Background(), env.DB, scope.HouseholdID(), changes.ScopeList)
	if err != nil {
		t.Fatal(err)
	}
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	if row := listRowViaAPI(t, handler, itemID); row != nil {
		t.Fatalf("auto line still on the list: %#v", row)
	}
	lc := lastChangeViaAPI(t, handler, shopping.ItemLineKey(itemID))
	if lc == nil || lc["effect"] != "taken_off" || lc["cause"] != "put_away" || lc["reason"] != "on_hand_meets_par" ||
		lc["fromQty"] != float64(1) || lc["toQty"] != float64(0) {
		t.Fatalf("change %#v", lc)
	}
	// not exposed by any endpoint: how many list_line_changes rows exist for the line (lastChange shows only the latest)
	var changeRows int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ? AND line_key = ?`,
		scope.HouseholdID(), shopping.ItemLineKey(itemID)).Scan(&changeRows); err != nil || changeRows != 1 {
		t.Fatalf("change rows for line %d err %v", changeRows, err)
	}
	var doc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	key := shopping.ItemLineKey(itemID)
	for _, row := range doc.Items {
		if row["itemId"] == itemID {
			t.Fatalf("item still in items[] %#v", row)
		}
	}
	var inOff bool
	for _, row := range doc.OffList {
		if row["id"] != key {
			continue
		}
		inOff = true
		if name, _ := row["name"].(string); name != "PutAwayPar" {
			t.Fatalf("offList name %q want PutAwayPar", name)
		}
		if row["id"] == "PutAwayPar" || row["id"] == itemID {
			t.Fatalf("offList id must be line_key, got %#v", row["id"])
		}
		if row["offListReason"] != "taken_off" {
			t.Fatalf("offListReason %#v", row["offListReason"])
		}
		lc, ok := row["lastChange"].(map[string]any)
		if !ok || lc["reason"] != "on_hand_meets_par" {
			t.Fatalf("lastChange %#v", row["lastChange"])
		}
		for _, k := range []string{"needsAttention", "sent", "canSendToCart", "storeId"} {
			if _, ok := row[k]; !ok {
				t.Fatalf("offList missing %q", k)
			}
		}
		if _, ok := row["basis"]; ok {
			t.Fatal("offList must omit legacy basis")
		}
	}
	if !inOff {
		t.Fatal("missing offList row")
	}
	cursorAfter, err := changes.Current(context.Background(), env.DB, scope.HouseholdID(), changes.ScopeList)
	if err != nil {
		t.Fatal(err)
	}
	if cursorAfter == cursorBefore {
		t.Fatalf("list cursor unchanged after put_away delete")
	}
}

// TestReplanPersonEditDoesNotRewriteLineChanges — PATCH qty leaves list_line_changes byte-identical.
func TestReplanPersonEditDoesNotRewriteLineChanges(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t11", "T11", "item-571-marker")
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, from_qty, to_qty, at, trip_seq)
		VALUES (?, 'item:item-571-marker', 'amount_up', 'taken_out', 1, 2, '2026-01-15T10:00:00Z', 0)`, scope.HouseholdID())
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
		VALUES ('line-t11', ?, ?, 'item-571-marker', 2, 'manual', datetime('now'))`, scope.HouseholdID(), scope.HouseholdID())
	before := lastChangeViaAPI(t, handler, "item:item-571-marker")
	if before == nil || before["effect"] != "amount_up" {
		t.Fatalf("seeded lastChange: %#v", before)
	}
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/line-t11", `{"quantity":3}`, http.StatusOK)
	after := lastChangeViaAPI(t, handler, "item:item-571-marker")
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("lastChange changed: %#v -> %#v", before, after)
	}
}

// listRowViaAPI returns the GET /api/shopping-list row for an item, or nil.
func listRowViaAPI(t *testing.T, handler http.Handler, itemID string) map[string]any {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row["itemId"] == itemID {
			return row
		}
	}
	return nil
}

// statusItemRowViaAPI returns the status=1 items[] row for an item, or nil.
// Unlike the plain list it includes purchased lines.
func statusItemRowViaAPI(t *testing.T, handler http.Handler, itemID string) map[string]any {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	var doc struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	for _, row := range doc.Items {
		if row["itemId"] == itemID {
			return row
		}
	}
	return nil
}

// listHasLineViaAPI reports whether GET /api/shopping-list has a row with that id.
func listHasLineViaAPI(t *testing.T, handler http.Handler, lineID string) bool {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row["id"] == lineID {
			return true
		}
	}
	return false
}

// lastChangeViaAPI returns the lastChange the status list shows for a line key
// (an on-list item row or an off-list row), or nil when there is none.
func lastChangeViaAPI(t *testing.T, handler http.Handler, lineKey string) map[string]any {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	var doc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	for _, row := range doc.Items {
		if itemID, _ := row["itemId"].(string); itemID != "" && shopping.ItemLineKey(itemID) == lineKey {
			lc, _ := row["lastChange"].(map[string]any)
			return lc
		}
	}
	for _, row := range doc.OffList {
		if row["id"] == lineKey {
			lc, _ := row["lastChange"].(map[string]any)
			return lc
		}
	}
	return nil
}

func assertOffListReasonHTTP(t *testing.T, handler http.Handler, lineKey, wantReason, wantName string, provider ...string) {
	t.Helper()
	path := "/api/shopping-list?status=1"
	if len(provider) > 0 && provider[0] != "" {
		path += "&provider=" + provider[0]
	}
	body := exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusOK)
	var doc struct {
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	for _, row := range doc.OffList {
		if row["id"] != lineKey {
			continue
		}
		if row["offListReason"] != wantReason {
			t.Fatalf("offListReason got %#v want %q row %#v", row["offListReason"], wantReason, row)
		}
		id, _ := row["id"].(string)
		name, _ := row["name"].(string)
		if name == "" || name == id {
			t.Fatalf("offList name must be non-empty and not the line key; id=%q name=%q", id, name)
		}
		if wantName != "" && name != wantName {
			t.Fatalf("name got %q want %q", name, wantName)
		}
		return
	}
	t.Fatalf("offList missing %q", lineKey)
}

func exchangeStatusJSON(t *testing.T, handler http.Handler, query string) []byte {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, query, "", http.StatusOK)
	var doc map[string]any
	if err := json.Unmarshal(body, &doc); err == nil {
		if _, ok := doc["items"]; ok {
			assertNoReservedReasons(t, doc)
		}
	}
	return body
}

func seedCartLineFailedSend(t *testing.T, db *sql.DB, hid, itemID, reason string) {
	t.Helper()
	at := time.Now().UTC().Format(time.RFC3339)
	mustExecTest(t, db, `INSERT INTO cart_line_results (household_id, provider_id, item_id, status, reason, quantity, attempted_at)
		VALUES (?, 'kroger', ?, 'failed', ?, 1, ?)`, hid, itemID, reason, at)
}

func assertSummaryCountsHTTP(t *testing.T, handler http.Handler, shortNow, needsAttention, notOnList int) {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/summary", "", http.StatusOK)
	var sum struct {
		ShortNow       int `json:"shortNow"`
		NeedsAttention int `json:"needsAttention"`
		NotOnList      int `json:"notOnList"`
	}
	if err := json.Unmarshal(body, &sum); err != nil {
		t.Fatal(err)
	}
	if sum.ShortNow != shortNow || sum.NeedsAttention != needsAttention || sum.NotOnList != notOnList {
		t.Fatalf("summary shortNow=%d needsAttention=%d notOnList=%d want %d %d %d",
			sum.ShortNow, sum.NeedsAttention, sum.NotOnList, shortNow, needsAttention, notOnList)
	}
}

func assertExactlyOneLineKeyPlacement(t *testing.T, items, offList []map[string]any, key string) {
	t.Helper()
	n := 0
	for _, row := range items {
		if lk, ok := row["lineKey"].(string); ok && lk == key {
			n++
		}
	}
	for _, row := range offList {
		if id, ok := row["id"].(string); ok && id == key {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("lineKey %q placements across items/offList = %d want 1", key, n)
	}
}

func assertPurchasedAtSet(t *testing.T, row map[string]any) {
	t.Helper()
	pa, ok := row["purchasedAt"]
	if !ok || pa == nil {
		t.Fatalf("purchasedAt missing or null %#v", row)
	}
	if s, ok := pa.(string); !ok || s == "" {
		t.Fatalf("purchasedAt %#v want non-empty string", pa)
	}
}

func countReplanAttnFromListDoc(items, offList []map[string]any) int {
	n := 0
	for _, row := range items {
		if na, ok := row["needsAttention"].(map[string]any); ok && na != nil {
			n++
		}
	}
	for _, row := range offList {
		if na, ok := row["needsAttention"].(map[string]any); ok && na != nil {
			n++
		}
	}
	return n
}

const (
	replanQueryBaseline = 42 // Q0: one status=1 GET with empty staged cart (batch snapshot + plan view)
	replanQueryPerChunk = 8  // k ≤ 8 incremental queries per 50 list lines
	replanQueryChunk    = 50
)

// TestReplanLineChangesStayInTheirHousehold — foreign household data never appears.
func TestReplanLineChangesStayInTheirHousehold(t *testing.T) {
	fx := newTwoHouseholds(t)
	mustExecTest(t, fx.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq)
		VALUES (?, 'item:item-571-b-only', 'added', 'taken_out', '2026-01-01T00:00:00Z', 0)`, fx.Birch.ID)
	mustExecTest(t, fx.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq, actor_user_id)
		VALUES (?, 'item:item-571-a', 'added', 'taken_out', '2026-01-02T00:00:00Z', 0, 'user-1')`, fx.Alder.ID)
	// not exposed by any endpoint: another household's list_line_changes count
	var bCount int
	if err := fx.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, fx.Birch.ID).Scan(&bCount); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/shopping-list?status=1", nil)
	stampHousehold(t, req, fx.Alder)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	raw := rec.Body.String()
	if strings.Contains(raw, "item:item-571-b-only") || strings.Contains(raw, "B-ONLY-ACTOR") {
		t.Fatalf("leak in body %s", raw)
	}
	handler, db, cookie := accountsAuthedReplanHandler(t)
	foreign := cedarHousehold(t, db)
	reqCross := accountsRequest(http.MethodGet, "/api/shopping-list?status=1", cookie, nil, app.EntryPublic, "")
	reqCross.Header.Set("X-Household-Id", foreign)
	rec2 := httptest.NewRecorder()
	handler.ServeHTTP(rec2, reqCross)
	const want = `{"error":"Stockbot couldn't find that. It may have been removed.","code":"not_found"}`
	if rec2.Code != http.StatusNotFound || rec2.Body.String() != want {
		t.Fatalf("cross household status %d body %s", rec2.Code, rec2.Body.String())
	}
	var bAfter int
	if err := fx.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, fx.Birch.ID).Scan(&bAfter); err != nil {
		t.Fatal(err)
	}
	if bAfter != bCount {
		t.Fatalf("B count changed")
	}
}

// TestReplanUsageLearnedUsesDenverDay — day 30 Denver fires usage_learned via coalescer tick.
func TestReplanUsageLearnedUsesDenverDay(t *testing.T) {
	t.Setenv("TZ", "America/Denver")
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, func(context.Context, tenant.Scope, time.Time) ([]shopping.PlannedLine, []shopping.ShelfMember, error) {
		return []shopping.PlannedLine{{ItemID: "item-571-ul", Quantity: 1}}, nil, nil
	}, shopping.NewStore(db))
	scope := primaryScope(t, db)
	loc, _ := time.LoadLocation("America/Denver")
	start := time.Date(2026, 1, 1, 10, 0, 0, 0, loc)
	day30FivePM := time.Date(2026, 1, 31, 17, 0, 0, 0, loc)
	coalescer.SetClock(func() time.Time { return day30FivePM })
	mustExecTest(t, db, `INSERT INTO household_settings (household_id, key, value) VALUES (?, 'onboarding_started_at', ?)`,
		scope.HouseholdID(), start.UTC().Format(time.RFC3339))
	createItemViaStockIn(t, db, product.NewCatalog(db), "user-1", "prod-ul", "UL", "item-571-ul")
	negativeUTC := time.Date(2026, 1, 31, 0, 0, 0, 0, time.UTC)
	if ok, _ := shopping.UsageLearnedEligible(db, scope.HouseholdID(), negativeUTC); ok {
		t.Fatal("2026-01-31 00:00 UTC (5PM MST Denver day 29) must not be eligible")
	}
	if err := coalescer.TickUsageLearned(context.Background(), scope.HouseholdID()); err != nil {
		t.Fatal(err)
	}
	_ = coalescer.Drain(context.Background(), scope.HouseholdID(), time.Second)
	// not exposed by any endpoint: this test drives the coalescer without an HTTP handler
	var cause string
	if err := db.QueryRow(`SELECT cause FROM list_line_changes WHERE household_id = ? LIMIT 1`, scope.HouseholdID()).Scan(&cause); err != nil {
		t.Fatal(err)
	}
	if cause != string(shopping.CauseUsageLearned) {
		t.Fatalf("cause %q", cause)
	}
}

// TestReplanPutAwayPreservesRowKinds — purchased, touched, and group lines survive put_away to par.
func TestReplanPutAwayPreservesRowKinds(t *testing.T) {
	t.Run("purchased", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		const itemID = "item-t34-purchased"
		const prodID = "prod-t34-purchased"
		const barcode = "571034000001"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, "T34Purch", itemID)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		autoRow := listRowViaAPI(t, handler, itemID)
		if autoRow == nil {
			t.Fatal("auto line missing after fill")
		}
		lineID, _ := autoRow["id"].(string)
		purchasedAt := time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC).Format(time.RFC3339Nano)
		mustExecTest(t, env.DB, `UPDATE shopping_list_items SET purchased_at = ? WHERE id = ?`, purchasedAt, lineID)
		beforeRow := statusItemRowViaAPI(t, handler, itemID)
		if beforeRow == nil {
			t.Fatal("purchased line missing")
		}
		changeBefore := lastChangeViaAPI(t, handler, shopping.ItemLineKey(itemID))
		if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), barcode, prodID, "global", ""); err != nil {
			t.Fatal(err)
		}
		created := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"`+barcode+`","direction":"stock_in","userId":"user-1"}`, http.StatusCreated)
		var scan struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(created, &scan)
		env.Refresher.Wait()
		exchangeJSON(t, handler, http.MethodPost, "/api/scans/"+scan.ID+"/commit", ``, http.StatusOK)
		exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
		exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		afterRow := statusItemRowViaAPI(t, handler, itemID)
		if afterRow == nil || afterRow["quantity"] != beforeRow["quantity"] || afterRow["purchasedAt"] != beforeRow["purchasedAt"] {
			t.Fatalf("purchased row changed: %#v -> %#v", beforeRow, afterRow)
		}
		if changeAfter := lastChangeViaAPI(t, handler, shopping.ItemLineKey(itemID)); !reflect.DeepEqual(changeBefore, changeAfter) {
			t.Fatalf("lastChange %#v -> %#v", changeBefore, changeAfter)
		}
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		var doc struct {
			Items   []map[string]any `json:"items"`
			OffList []map[string]any `json:"offList"`
		}
		_ = json.Unmarshal(body, &doc)
		var inItems bool
		key := shopping.ItemLineKey(itemID)
		var itemRow map[string]any
		for _, row := range doc.Items {
			if row["itemId"] == itemID {
				inItems = true
				itemRow = row
			}
		}
		if !inItems {
			t.Fatal("purchased row missing from items")
		}
		assertExactlyOneLineKeyPlacement(t, doc.Items, doc.OffList, key)
		assertPurchasedAtSet(t, itemRow)
		for _, row := range doc.OffList {
			if row["id"] == key {
				t.Fatal("purchased row in offList")
			}
		}
		registerOpenAndKroger(env)
		exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
		if gone := statusItemRowViaAPI(t, handler, itemID); gone != nil {
			t.Fatalf("new cart should remove purchased row: %#v", gone)
		}
	})
	t.Run("edited_line_goes_once_stock_covers_it", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		const itemID = "item-t34-touched"
		const prodID = "prod-t34-touched"
		const barcode = "571034000002"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, "T34Touched", itemID)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		autoRow := listRowViaAPI(t, handler, itemID)
		if autoRow == nil {
			t.Fatal("auto line missing after fill")
		}
		lineID, _ := autoRow["id"].(string)
		mustExecTest(t, env.DB, `UPDATE shopping_list_items SET touched = 1, touched_expires_trip = (SELECT trip_seq + 1 FROM households WHERE id = household_id) WHERE id = ?`, lineID)
		if row := listRowViaAPI(t, handler, itemID); row == nil || row["touched"] != true {
			t.Fatalf("line should be edited before the stock-in: %#v", row)
		}
		if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), barcode, prodID, "global", ""); err != nil {
			t.Fatal(err)
		}
		created := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"`+barcode+`","direction":"stock_in","userId":"user-1"}`, http.StatusCreated)
		var scan struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(created, &scan)
		env.Refresher.Wait()
		exchangeJSON(t, handler, http.MethodPost, "/api/scans/"+scan.ID+"/commit", ``, http.StatusOK)
		exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
		exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		if left := listRowViaAPI(t, handler, itemID); left != nil {
			t.Fatalf("an edited line must go once stock covers it: %#v", left)
		}
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		var doc struct {
			Items   []map[string]any `json:"items"`
			OffList []map[string]any `json:"offList"`
		}
		_ = json.Unmarshal(body, &doc)
		for _, row := range doc.Items {
			if row["itemId"] == itemID {
				t.Fatalf("covered line still listed: %#v", row)
			}
		}
		for _, row := range doc.OffList {
			if row["id"] == shopping.ItemLineKey(itemID) && row["offListReason"] != "taken_off" {
				t.Fatalf("a covered line is only listed as taken off: %#v", row)
			}
		}
	})
	t.Run("edited_group_line_goes_once_stock_covers_it", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		const itemA = "item-t34-ga"
		const prodA = "prod-t34-ga"
		const prodB = "prod-t34-gb"
		const barcode = "571034000003"
		groupID := "grp-t34"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodA, "GA", itemA)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodB, "GB", "item-t34-gb")
		mustExecTest(t, env.DB, `INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed) VALUES (?, ?, ?, 'G34', 'g34', 'favorite', 1)`,
			groupID, scope.HouseholdID(), scope.HouseholdID())
		mustExecTest(t, env.DB, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, ?, ?), (?, ?, ?)`,
			scope.HouseholdID(), groupID, prodA, scope.HouseholdID(), groupID, prodB)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/groups/"+groupID+"/target", `{"kind":"items","value":3}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		lineID := "line-t34-group"
		mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, group_id, quantity, source, created_at)
			VALUES (?, ?, ?, ?, ?, 1, 'auto', datetime('now'))`,
			lineID, scope.HouseholdID(), scope.HouseholdID(), itemA, groupID)
		mustExecTest(t, env.DB, `UPDATE shopping_list_items SET touched = 1, touched_expires_trip = (SELECT trip_seq + 1 FROM households WHERE id = household_id) WHERE id = ?`, lineID)
		if !listHasLineViaAPI(t, handler, lineID) {
			t.Fatal("edited group line should be on the list before the stock-in")
		}
		if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), barcode, prodA, "global", ""); err != nil {
			t.Fatal(err)
		}
		created := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"`+barcode+`","direction":"stock_in","userId":"user-1"}`, http.StatusCreated)
		var scan struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(created, &scan)
		env.Refresher.Wait()
		exchangeJSON(t, handler, http.MethodPost, "/api/scans/"+scan.ID+"/commit", ``, http.StatusOK)
		exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
		if listHasLineViaAPI(t, handler, lineID) {
			t.Fatal("an edited group line must go once stock covers the goal")
		}
	})
	t.Run("purchased_group", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		const itemA = "item-t34-pgrp-a"
		const prodA = "prod-t34-pgrp-a"
		const prodB = "prod-t34-pgrp-b"
		const barcode = "571034000004"
		groupID := "grp-t34-purch"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodA, "PGA", itemA)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodB, "PGB", "item-t34-pgrp-b")
		mustExecTest(t, env.DB, `INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed) VALUES (?, ?, ?, 'GP', 'gp', 'favorite', 1)`,
			groupID, scope.HouseholdID(), scope.HouseholdID())
		mustExecTest(t, env.DB, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, ?, ?), (?, ?, ?)`,
			scope.HouseholdID(), groupID, prodA, scope.HouseholdID(), groupID, prodB)
		purchasedLine := "line-t34-pgrp-purch"
		openLine := "line-t34-pgrp-open"
		mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, group_id, quantity, source, purchased_at, created_at)
			VALUES (?, ?, ?, ?, ?, 2, 'auto', '2026-03-01T12:00:00Z', datetime('now')),
			(?, ?, ?, ?, ?, 1, 'auto', NULL, datetime('now'))`,
			purchasedLine, scope.HouseholdID(), scope.HouseholdID(), itemA, groupID,
			openLine, scope.HouseholdID(), scope.HouseholdID(), itemA, groupID)
		beginUsing(t, env.DB, time.Now())
		store := shopping.NewStore(env.DB)
		groupKey := shopping.GroupLineKey(groupID)
		if err := store.ScopedSavePlannedLines(context.Background(), scope, shopping.ScopedSaveParams{
			Lines:        []shopping.PlannedLine{{ItemID: itemA, GroupKey: groupID, Quantity: 0}},
			Members:      []shopping.ShelfMember{{ItemID: itemA, GroupKey: groupID}, {ItemID: "item-t34-pgrp-b", GroupKey: groupID}},
			AffectedKeys: map[string]struct{}{groupKey: {}},
			Cause:        shopping.CausePutAway,
			Now:          time.Now().UTC(),
		}); err != nil {
			t.Fatal(err)
		}
		// not exposed by any endpoint: the status list merges a group's rows into one line
		var openCount, purchCount int
		if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_items WHERE id = ?`, openLine).Scan(&openCount); err != nil {
			t.Fatal(err)
		}
		if openCount != 0 {
			t.Fatalf("open group row count %d want 0 (purchased group sibling put_away)", openCount)
		}
		if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_items WHERE id = ?`, purchasedLine).Scan(&purchCount); err != nil || purchCount != 1 {
			t.Fatalf("purchased group row count %d", purchCount)
		}
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		var doc struct {
			Items   []map[string]any `json:"items"`
			OffList []map[string]any `json:"offList"`
		}
		_ = json.Unmarshal(body, &doc)
		var groupItem map[string]any
		for _, row := range doc.Items {
			if row["lineKey"] == groupKey {
				groupItem = row
			}
		}
		if groupItem == nil {
			t.Fatal("purchased group row missing from items")
		}
		assertExactlyOneLineKeyPlacement(t, doc.Items, doc.OffList, groupKey)
		assertPurchasedAtSet(t, groupItem)
		lc, _ := groupItem["lastChange"].(map[string]any)
		if lc == nil || lc["effect"] != "taken_off" {
			t.Fatalf("lastChange %#v want taken_off on purchased group row", groupItem["lastChange"])
		}
		for _, row := range doc.OffList {
			if row["id"] == groupKey {
				t.Fatal("purchased group must not appear in offList")
			}
		}
	})
}

// TestReplanPurchasedSiblingOpenRowChanges — purchased finished + fill open row; put_away writes taken_off.
func TestReplanPurchasedSiblingOpenRowChanges(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	const itemID = "item-t34-sibling"
	const prodID = "prod-t34-sibling"
	const barcode = "571034000005"
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, "Sibling", itemID)
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	autoRow := listRowViaAPI(t, handler, itemID)
	if autoRow == nil {
		t.Fatal("auto line missing after fill")
	}
	autoLine, _ := autoRow["id"].(string)
	purchasedAt := time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC).Format(time.RFC3339Nano)
	mustExecTest(t, env.DB, `UPDATE shopping_list_items SET purchased_at = ? WHERE id = ?`, purchasedAt, autoLine)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
		VALUES ('line-t34-open-sibling', ?, ?, ?, 1, 'auto', datetime('now'))`,
		scope.HouseholdID(), scope.HouseholdID(), itemID)
	key := shopping.ItemLineKey(itemID)
	store := shopping.NewStore(env.DB)
	if err := store.ScopedSavePlannedLines(context.Background(), scope, shopping.ScopedSaveParams{
		Lines:        []shopping.PlannedLine{{ItemID: itemID, Quantity: 0}},
		AffectedKeys: map[string]struct{}{key: {}},
		Cause:        shopping.CausePutAway,
		Now:          time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	if lc := lastChangeViaAPI(t, handler, key); lc == nil || lc["effect"] != "taken_off" {
		t.Fatalf("change %#v want taken_off", lc)
	}
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	var doc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	assertExactlyOneLineKeyPlacement(t, doc.Items, doc.OffList, key)
	var itemRow map[string]any
	for _, row := range doc.Items {
		if lk, _ := row["lineKey"].(string); lk == key {
			itemRow = row
		}
	}
	if itemRow == nil {
		t.Fatal("purchased sibling row missing from items")
	}
	assertPurchasedAtSet(t, itemRow)
	lc, _ := itemRow["lastChange"].(map[string]any)
	if lc == nil || lc["effect"] != "taken_off" {
		t.Fatalf("lastChange %#v want taken_off on purchased row in items", itemRow["lastChange"])
	}
	for _, row := range doc.OffList {
		if row["id"] == key {
			t.Fatal("taken_off key must not also appear in offList when purchased row is in items")
		}
	}
}

func countReplanShortNowFromMaps(items []map[string]any) int {
	n := 0
	for _, item := range items {
		q, _ := item["quantity"].(float64)
		if q <= 0 {
			continue
		}
		if na, ok := item["needsAttention"]; ok && na != nil {
			continue
		}
		n++
	}
	return n
}

func accountsAuthedReplanHandler(t *testing.T) (http.Handler, *sql.DB, string) {
	t.Helper()
	db := setupTestDB(t)
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	if err := svc.Ensure(t.Context()); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	setup := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "list replan", "email": "w3-t30@test", "password": "correct horse",
	}, app.EntryPublic, "")
	if setup.Code != http.StatusOK {
		t.Fatal(setup.Body.String())
	}
	login := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"email": "w3-t30@test", "password": "correct horse",
	}, app.EntryPublic, "")
	return handler, db, cookieFrom(t, login, site.SessionCookie().Name)
}

// TestReplanBatchScanCommitEnqueuesCoalescer — batch variant.
func TestReplanBatchScanCommitEnqueuesCoalescer(t *testing.T) {
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, emptyReplanPlan(db), shopping.NewStore(db))
	coalescer.SetDebounce(time.Hour)
	handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-31b", "B", "item-571-31b")
	if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "571310000032", "prod-571-31b", "global", ""); err != nil {
		t.Fatal(err)
	}
	b1 := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"571310000032","direction":"stock_out","userId":"user-1"}`, http.StatusCreated)
	b2 := exchangeJSON(t, handler, http.MethodPost, "/api/scans", `{"barcode":"571310000032","direction":"stock_out","userId":"user-1"}`, http.StatusCreated)
	var c1, c2 struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(b1, &c1)
	_ = json.Unmarshal(b2, &c2)
	env.Refresher.Wait()
	exchangeJSON(t, handler, http.MethodPost, "/api/scans/batch-commit",
		`{"scanEntryIds":["`+c1.ID+`","`+c2.ID+`"],"commit":true}`, http.StatusOK)
	if coalescer.EnqueueCallCount.Load() < 1 {
		t.Fatal("batch commit did not enqueue coalescer")
	}
}
