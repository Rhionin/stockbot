package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/changes"
)

// getStatements serves one GET and returns every statement it ran, with the
// pool that ran it.
func getStatements(t *testing.T, handler http.Handler, route string) []app.PoolStatement {
	t.Helper()
	ctx, usage := app.WithPoolUsage(t.Context())
	usage.RecordStatements()
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, route, nil).WithContext(ctx))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s = %d %s", route, rec.Code, rec.Body.String())
	}
	return usage.Statements()
}

func TestShoppingListGetRunsNoStatementOnTheWriter(t *testing.T) {
	handler, _, _, _ := tracedPantry(t, 4)
	exchangeJSON(t, handler, http.MethodPost, "/api/products", `{"name":"Zebra Oats 4417"}`, http.StatusCreated)
	for _, route := range []string{
		"/api/shopping-list",
		"/api/shopping-list?status=1",
		"/api/shopping-list?since=list:none",
		"/api/shopping-list?status=1&since=list:none",
	} {
		t.Run(route, func(t *testing.T) {
			stmts := getStatements(t, handler, route)
			if len(stmts) < 3 {
				t.Fatalf("only %d statements recorded", len(stmts))
			}
			for _, s := range stmts {
				if s.Pool == app.PoolWriter {
					t.Errorf("read through the writer: %s", strings.Join(strings.Fields(s.SQL), " "))
				}
			}
		})
	}
}

var householdScan = regexp.MustCompile(`^SCAN (items|item_instances|consumption_events|stock_in_events|item_targets|shopping_list_items|list_line_changes|item_deals|staged_cart_skips)\b`)

// The statements are the ones a real request ran, so a rewritten query is
// checked instead of a copy of it.
func TestShoppingListGetStatementsDoNotScanHouseholdTables(t *testing.T) {
	handler, _, writer, _ := tracedPantry(t, 4)
	exchangeJSON(t, handler, http.MethodPost, "/api/products", `{"name":"Zebra Oats 4417"}`, http.StatusCreated)
	stmts := getStatements(t, handler, "/api/shopping-list?status=1")
	if len(stmts) < 5 {
		t.Fatalf("only %d statements; the lock needs the real path", len(stmts))
	}
	for _, s := range stmts {
		args := make([]any, strings.Count(s.SQL, "?"))
		rows, err := writer.Query("EXPLAIN QUERY PLAN "+s.SQL, args...)
		if err != nil {
			t.Fatalf("explain %q: %v", s.SQL, err)
		}
		inCorrelated := map[int]bool{}
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			inCorrelated[id] = inCorrelated[parent] || strings.HasPrefix(detail, "CORRELATED")
			if householdScan.MatchString(detail) {
				t.Errorf("%q in: %s", detail, strings.Join(strings.Fields(s.SQL), " "))
			}
			if inCorrelated[id] && strings.HasPrefix(detail, "SEARCH ") && strings.HasSuffix(detail, "(household_id=?)") {
				t.Errorf("correlated subquery searches a household per row: %q in: %s", detail, strings.Join(strings.Fields(s.SQL), " "))
			}
		}
		rows.Close()
	}
}

// A reader connection sees what the writer committed, so a client holding the
// cursor from before a write must still be told the list changed.
func TestShoppingListSinceCursorSeesWriteThroughReader(t *testing.T) {
	handler, _, writer, _ := tracedPantry(t, 4)
	created := exchangeJSON(t, handler, http.MethodPost, "/api/products", `{"name":"Zebra Oats 4417"}`, http.StatusCreated)
	var product struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(created, &product); err != nil || product.ID == "" {
		t.Fatalf("product = %s (%v)", created, err)
	}
	var itemID string
	if err := writer.QueryRow(`SELECT id FROM items WHERE product_id = ?`, product.ID).Scan(&itemID); err != nil {
		t.Fatal(err)
	}
	var household string
	if err := writer.QueryRow(`SELECT household_id FROM items WHERE id = ?`, itemID).Scan(&household); err != nil {
		t.Fatal(err)
	}
	cursor, err := changes.Current(t.Context(), writer, household, changes.ScopeList)
	if err != nil {
		t.Fatal(err)
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/items", `{"itemId":"`+itemID+`","quantity":3}`, http.StatusCreated)

	var after struct {
		Changed bool `json:"changed"`
		Items   []struct {
			ItemID string `json:"itemId"`
		} `json:"items"`
	}
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?since="+cursor, "", http.StatusOK)
	if err := json.Unmarshal(body, &after); err != nil {
		t.Fatal(err)
	}
	if !after.Changed {
		t.Fatalf("changed = false after a write: %s", body)
	}
	found := false
	for _, it := range after.Items {
		found = found || it.ItemID == itemID
	}
	if !found {
		t.Fatalf("new item missing from %s", body)
	}
}

type releaseOnRead struct {
	io.Reader
	release  func()
	released bool
}

func (r *releaseOnRead) Read(p []byte) (int, error) {
	if !r.released {
		r.released = true
		r.release()
	}
	return r.Reader.Read(p)
}

// Only the request that ran statements on a pool is told it waited there.
func TestPoolWaitSpanOnlyForRequestsThatUsedThePool(t *testing.T) {
	handler, tr, writer, _ := tracedPantry(t, 4)
	held, err := writer.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/products", strings.NewReader(`{"name":"Waiter 77"}`)))
	}()
	for writer.Stats().WaitCount == 0 {
		runtime.Gosched()
	}

	// The writer wait must finish while the telemetry request is in flight, so
	// the pool-wide wait delta is non-zero and only the usage guard keeps the span off.
	body := &releaseOnRead{
		Reader: strings.NewReader(`{"kind":"js_error","page":"/x","message":"boom","session":"s"}`),
		release: func() {
			held.Close()
			for writer.Stats().WaitDuration == 0 {
				runtime.Gosched()
			}
		},
	}
	post := httptest.NewRequest(http.MethodPost, "/api/telemetry/client", body)
	post.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, post)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("telemetry = %d", rec.Code)
	}
	if !body.released {
		t.Fatal("telemetry handler never read its body, so the writer wait did not overlap it")
	}
	wg.Wait()

	poolWaits := func(name string) []string {
		var pools []string
		for _, s := range transactionNamed(t, tr, name).Spans {
			if s.Op == "db.pool.wait" {
				pools = append(pools, spanData(s, "db.pool"))
			}
		}
		return pools
	}
	if got := poolWaits("POST /api/telemetry/client"); len(got) != 0 {
		t.Errorf("database-free request got pool wait spans %v", got)
	}
	if got := poolWaits("POST /api/products"); len(got) != 1 || got[0] != app.PoolWriter {
		t.Errorf("request that waited got spans %v, want one writer span", got)
	}
}
