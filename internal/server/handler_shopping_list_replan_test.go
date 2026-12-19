package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// TestReplanInvalidLineChangeEnumsRejected — invalid effect/cause is rejected.
func TestReplanInvalidLineChangeEnumsRejected(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "invalid effect rejected",
		setup: func(env testEnv) {
			scope := primaryScope(env.T, env.DB)
			mustExec(env, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq) VALUES (?, 'item:item-571-a', 'added', 'taken_out', '2026-01-01T00:00:00Z', 0)`, scope.HouseholdID())
		},
		afterRequest: func(env testEnv) {
			scope := primaryScope(env.T, env.DB)
			var before int
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, scope.HouseholdID()).Scan(&before); err != nil {
				env.T.Fatal(err)
			}
			ch := shopping.LineChange{LineKey: "item:item-571-b", Effect: shopping.Effect("bad_effect"), Cause: shopping.CauseTakenOut, At: time.Now().UTC(), TripSeq: 0}
			if err := ch.Validate(); err == nil {
				env.T.Fatal("expected validation failure")
			}
			var after int
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, scope.HouseholdID()).Scan(&after); err != nil {
				env.T.Fatal(err)
			}
			if after != before {
				env.T.Fatalf("count changed %d -> %d", before, after)
			}
		},
		httpExchange: httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK},
	}})
}

// TestReplanStatusEnvelopeKeys — status=1 since changed + unchanged with cache headers.
func TestReplanStatusEnvelopeKeys(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	beginUsing(t, env.DB, time.Now())
	mustReplanSeedItem(t, env)
	mustExecTest(t, env.DB, `UPDATE households SET trip_closed_at = '2026-01-15T10:00:00Z', trip_closed_cause = 'new_cart' WHERE id = ?`, scope.HouseholdID())
	cursor, err := changes.Current(context.Background(), env.DB, scope.HouseholdID(), changes.ScopeList)
	if err != nil {
		t.Fatal(err)
	}
	itemID := "item-w3-t21"
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
	defaultChangedPath := "/api/shopping-list?since=" + cursor
	reqDef := httptest.NewRequest(http.MethodGet, defaultChangedPath, nil)
	recDef := httptest.NewRecorder()
	handler.ServeHTTP(recDef, reqDef)
	if recDef.Code != http.StatusOK {
		t.Fatalf("default changed since status %d", recDef.Code)
	}
	var defaultDoc map[string]any
	if err := json.Unmarshal(recDef.Body.Bytes(), &defaultDoc); err != nil {
		t.Fatal(err)
	}
	if defaultDoc["changed"] != true {
		t.Fatalf("expected changed:true %#v", defaultDoc)
	}
	quietCursor, _ := defaultDoc["cursor"].(string)
	if quietCursor == "" {
		t.Fatal("missing cursor on changed response")
	}
	changedPath := "/api/shopping-list?status=1&since=" + cursor
	req := httptest.NewRequest(http.MethodGet, changedPath, nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("changed since status %d %s", rec.Code, rec.Body.String())
	}
	var changedDoc map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &changedDoc); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"cursor", "listStale", "items", "offList", "stores", "attentionGroups", "storeDisabled", "lastTripEndedAt", "lastTripEndedBy"} {
		if _, ok := changedDoc[k]; !ok {
			t.Fatalf("status=1 since missing %q", k)
		}
	}
	if _, has := changedDoc["changed"]; has {
		t.Fatalf("status=1 changed envelope must not include top-level changed %#v", changedDoc["changed"])
	}
	sameReq := httptest.NewRequest(http.MethodGet, "/api/shopping-list?since="+quietCursor, nil)
	sameRec := httptest.NewRecorder()
	handler.ServeHTTP(sameRec, sameReq)
	if sameRec.Code != http.StatusOK {
		t.Fatalf("unchanged since status %d", sameRec.Code)
	}
	var quiet map[string]any
	if err := json.Unmarshal(sameRec.Body.Bytes(), &quiet); err != nil {
		t.Fatal(err)
	}
	if quiet["changed"] != false {
		t.Fatalf("expected changed:false %#v", quiet)
	}
	if sameRec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control %q want no-store", sameRec.Header().Get("Cache-Control"))
	}
	reqFull := httptest.NewRequest(http.MethodGet, "/api/shopping-list?status=1", nil)
	recFull := httptest.NewRecorder()
	handler.ServeHTTP(recFull, reqFull)
	var fullDoc map[string]any
	if err := json.Unmarshal(recFull.Body.Bytes(), &fullDoc); err != nil {
		t.Fatal(err)
	}
	if _, bad := fullDoc["changed"]; bad {
		t.Fatal("full status=1 envelope must not include changed")
	}
	for _, k := range []string{"cursor", "listStale", "items", "offList", "stores", "attentionGroups"} {
		if _, ok := fullDoc[k]; !ok {
			t.Fatalf("missing key %q", k)
		}
	}
}

func mustReplanSeedItem(t *testing.T, env testEnv) string {
	t.Helper()
	const itemID = "item-w3-t21"
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-w3-t21", "T21", itemID)
	return itemID
}

// TestReplanGETDoesNotRewriteLineChanges — two GETs do not append list_line_changes.
func TestReplanGETDoesNotRewriteLineChanges(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, cause, at, trip_seq) VALUES (?, 'item:item-571-marker', 'amount_up', 'taken_out', '2026-01-15T10:00:00Z', 0)`, scope.HouseholdID())
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK})
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK})
	var count int
	var at string
	if err := env.DB.QueryRow(`SELECT COUNT(*), MAX(at) FROM list_line_changes WHERE household_id = ?`, scope.HouseholdID()).Scan(&count, &at); err != nil {
		t.Fatal(err)
	}
	if count != 1 || at != "2026-01-15T10:00:00Z" {
		t.Fatalf("GETs mutated changes: count=%d at=%q", count, at)
	}
}

// TestReplanNeedsAttentionKeyPresent — status=1 rows always include needsAttention.
func TestReplanNeedsAttentionKeyPresent(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "needsAttention key on status=1 items",
		setup: func(env testEnv) {
			beginUsing(env.T, env.DB, time.Now())
		},
		httpExchange: httpExchange{method: http.MethodGet, path: "/api/shopping-list?status=1", expectedStatus: http.StatusOK},
		afterRequest: func(env testEnv) {
			body, _ := ioReadAllRes(env)
			var doc struct {
				Items   []map[string]any `json:"items"`
				OffList []map[string]any `json:"offList"`
			}
			if err := json.Unmarshal(body, &doc); err != nil {
				env.T.Fatal(err)
			}
			for i, row := range doc.Items {
				if _, ok := row["needsAttention"]; !ok {
					env.T.Fatalf("items[%d] missing needsAttention: %#v", i, row)
				}
			}
			for i, row := range doc.OffList {
				if _, ok := row["needsAttention"]; !ok {
					env.T.Fatalf("offList[%d] missing needsAttention: %#v", i, row)
				}
			}
		},
	}})
}

// TestReplanScanCommitEnqueuesCoalescer — commit does not run Plan before HTTP returns.
func TestReplanScanCommitEnqueuesCoalescer(t *testing.T) {
	planDuringCommit := false
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, func(context.Context, tenant.Scope, time.Time) ([]shopping.PlannedLine, []shopping.ShelfMember, error) {
		planDuringCommit = true
		return nil, nil, nil
	}, shopping.NewStore(db))
	coalescer.SetDebounce(time.Hour)
	handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-31", "list replan 31", "item-571-31")
	if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "571310000031", "prod-571-31", "global", ""); err != nil {
		t.Fatal(err)
	}
	body := exchangeJSON(t, handler, http.MethodPost, "/api/scans",
		`{"barcode":"571310000031","direction":"stock_out","userId":"user-1"}`, http.StatusCreated)
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatal(err)
	}
	env.Refresher.Wait()
	exchangeJSON(t, handler, http.MethodPost, "/api/scans/"+created.ID+"/commit", ``, http.StatusOK)
	if planDuringCommit {
		t.Fatal("plan ran during commit HTTP")
	}
	if got := coalescer.EnqueueCallCount.Load(); got < 1 {
		t.Fatalf("enqueue calls = %d, want >=1", got)
	}
}

// TestReplanGETDoesNotEnqueueCoalescer — read routes do not enqueue.
func TestReplanGETDoesNotEnqueueCoalescer(t *testing.T) {
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, emptyReplanPlan(db), shopping.NewStore(db))
	handler, _ := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
	before := coalescer.EnqueueCallCount.Load()
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK})
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list/summary", expectedStatus: http.StatusOK})
	if got := coalescer.EnqueueCallCount.Load(); got != before {
		t.Fatalf("enqueue count %d -> %d on read-only GETs", before, got)
	}
}

// TestReplanListStaleOnDrainTimeout — drain timeout → 200 listStale; summary matches list qty.
func TestReplanListStaleOnDrainTimeout(t *testing.T) {
	db := setupTestDB(t)
	coalescer := shopping.NewListCoalescer(db, db, emptyReplanPlan(db), shopping.NewStore(db))
	coalescer.DrainGate = func() { time.Sleep(500 * time.Millisecond) }
	coalescer.SetDebounce(time.Millisecond)
	handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
	scope := primaryScope(t, env.DB)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-stale", "Stale", "item-571-stale")
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, note, created_at)
		VALUES ('line-571-stale', ?, ?, 'item-571-stale', 6, 'auto', '', datetime('now'))`, scope.HouseholdID(), scope.HouseholdID())
	_ = coalescer.Enqueue(context.Background(), scope, shopping.CauseListUpdated, []string{shopping.ItemLineKey("item-571-stale")}, shopping.BurstMeta{})
	time.Sleep(5 * time.Millisecond)
	var listBody, sumBody []byte
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		listBody = exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	}()
	go func() {
		defer wg.Done()
		sumBody = exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/summary", "", http.StatusOK)
	}()
	wg.Wait()
	if !strings.Contains(string(listBody), `"listStale":true`) {
		t.Fatalf("expected listStale true, body %s", listBody)
	}
	var listDoc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(listBody, &listDoc); err != nil {
		t.Fatal(err)
	}
	shortFromList := 0
	for _, item := range listDoc.Items {
		q, _ := item["quantity"].(float64)
		if q <= 0 {
			continue
		}
		if na, ok := item["needsAttention"]; ok && na != nil {
			continue
		}
		shortFromList++
	}
	if shortFromList < 1 {
		t.Fatalf("list short count %d", shortFromList)
	}
	offFromList := notOnListCount(listDoc.OffList)
	var sum struct {
		ShortNow  int  `json:"shortNow"`
		NotOnList int  `json:"notOnList"`
		ListStale bool `json:"listStale"`
	}
	if err := json.Unmarshal(sumBody, &sum); err != nil {
		t.Fatal(err)
	}
	if !sum.ListStale {
		t.Fatalf("summary listStale false: %s", sumBody)
	}
	if sum.ShortNow != shortFromList {
		t.Fatalf("summary shortNow %d list short count %d", sum.ShortNow, shortFromList)
	}
	if sum.NotOnList != offFromList {
		t.Fatalf("summary notOnList %d list offList %d", sum.NotOnList, offFromList)
	}
}

// TestReplanParallelGETNoDeadlock — parallel GETs complete.
func TestReplanParallelGETNoDeadlock(t *testing.T) {
	handler, env := setupTestWithDB(t)
	beginUsing(t, env.DB, time.Now())
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK})
		}()
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("deadlock on parallel GET")
	}
}

func emptyReplanPlan(db *sql.DB) shopping.PlanSnapshot {
	_ = db
	return func(context.Context, tenant.Scope, time.Time) ([]shopping.PlannedLine, []shopping.ShelfMember, error) {
		return nil, nil, nil
	}
}

func mustExecTest(t *testing.T, db *sql.DB, q string, args ...any) {
	t.Helper()
	if _, err := db.Exec(q, args...); err != nil {
		t.Fatal(err)
	}
}

func notOnListCount(off []map[string]any) int {
	n := 0
	for _, row := range off {
		if na, ok := row["needsAttention"]; ok && na != nil {
			continue
		}
		switch row["offListReason"] {
		case "removed", "opening", "taken_off", "zero_for_trip":
			n++
		}
	}
	return n
}

func TestReplanAfterGroupGoalsDropsSoloLinesOnce(t *testing.T) {
	_, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-r-a", "RA", "item-r-a")
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-r-b", "RB", "item-r-b")
	mustExecTest(t, env.DB, `INSERT INTO product_groups (id, household_id, user_id, name, name_key, goal_items) VALUES ('grp-r', ?, ?, 'R', 'r', 2)`, hid, hid)
	mustExecTest(t, env.DB, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, 'grp-r', 'prod-r-a'), (?, 'grp-r', 'prod-r-b')`, hid, hid)
	beginUsing(t, env.DB, time.Now().Add(-time.Hour))
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at) VALUES ('line-solo', ?, ?, 'item-r-a', 4, 'auto', datetime('now'))`, hid, hid)

	if err := app.ReplanAfterGroupGoals(context.Background(), env.DB, time.Now(), HouseholdListPlanner(env.DB)); err != nil {
		t.Fatal(err)
	}
	var solo int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_items WHERE household_id = ? AND COALESCE(group_id, '') = ''`, hid).Scan(&solo); err != nil {
		t.Fatal(err)
	}
	if solo != 0 {
		t.Fatalf("a stale solo line for a grouped product is still on the list")
	}
	var marked int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM household_settings WHERE household_id = ? AND key = 'list_replan_032'`, hid).Scan(&marked); err != nil || marked != 1 {
		t.Fatalf("refresh not recorded: %d %v", marked, err)
	}

	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at) VALUES ('line-later', ?, ?, 'item-r-b', 4, 'auto', datetime('now'))`, hid, hid)
	if err := app.ReplanAfterGroupGoals(context.Background(), env.DB, time.Now(), HouseholdListPlanner(env.DB)); err != nil {
		t.Fatal(err)
	}
	var later int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_items WHERE id = 'line-later'`).Scan(&later); err != nil || later != 1 {
		t.Fatalf("the refresh ran a second time: %d %v", later, err)
	}
}
