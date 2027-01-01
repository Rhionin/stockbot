package server

import (
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func seedFixtureStore(t *testing.T, db *sql.DB, householdID, name string) string {
	t.Helper()
	id := uuid.NewString()
	display := strings.TrimSpace(name) + " " + id[:8]
	key := strings.ToLower(display)
	return insertFixtureStore(t, db, householdID, id, display, key)
}

func seedFixtureStoreExact(t *testing.T, db *sql.DB, householdID, display, nameKey string) string {
	t.Helper()
	return insertFixtureStore(t, db, householdID, uuid.NewString(), strings.TrimSpace(display), strings.ToLower(strings.TrimSpace(nameKey)))
}

func insertFixtureStore(t *testing.T, db *sql.DB, householdID, id, display, key string) string {
	t.Helper()
	when := time.Now().UTC().Format(time.RFC3339Nano)
	var pos int
	if err := db.QueryRow(`SELECT COALESCE(MAX(position), -1) + 1 FROM stores WHERE household_id = ?`, householdID).Scan(&pos); err != nil {
		t.Fatal(err)
	}
	_, err := db.Exec(`
		INSERT INTO stores (id, household_id, name, name_key, kind, position, created_at, updated_at)
		VALUES (?, ?, ?, ?, 'physical', ?, ?, ?)`, id, householdID, display, key, pos, when, when)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func checkStoreForeignID(t *testing.T, fx *twoHouseholds) {
	t.Helper()
	storeID := seedFixtureStore(t, fx.DB, fx.Birch.ID, "Birch Market Q7")
	for _, tc := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodGet, "/api/stores/" + storeID + "/removal-preview", ""},
		{http.MethodDelete, "/api/stores/" + storeID, ""},
		{http.MethodPatch, "/api/stores/" + storeID, `{"name":"Other Q7"}`},
	} {
		body := strings.NewReader(tc.body)
		req := httptest.NewRequest(tc.method, tc.path, body)
		if tc.body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		stampHousehold(t, req, fx.Alder)
		rec := httptest.NewRecorder()
		fx.Handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s %s status %d body %s", tc.method, tc.path, rec.Code, rec.Body.String())
		}
		assertNoLeak(t, rec.Body.Bytes(), fx.Birch)
	}
}

func checkStoresListScoped(t *testing.T, fx *twoHouseholds) {
	t.Helper()
	alderBefore := countListedStores(t, fx)
	alderStoreID := seedFixtureStore(t, fx.DB, fx.Alder.ID, "Alder Visible Q7")
	birchStoreID := seedFixtureStore(t, fx.DB, fx.Birch.ID, "Hidden Birch Q7")
	wantCount := alderBefore + 1
	req := httptest.NewRequest(http.MethodGet, "/api/stores", nil)
	stampHousehold(t, req, fx.Alder)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	raw, _ := io.ReadAll(rec.Body)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/stores status %d body %s", rec.Code, raw)
	}
	assertNoLeak(t, raw, fx.Birch)
	if strings.Contains(string(raw), birchStoreID) {
		t.Fatalf("response contains Birch store id %q", birchStoreID)
	}
	var parsed struct {
		Stores []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"stores"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode stores list: %v", err)
	}
	if len(parsed.Stores) != wantCount {
		t.Fatalf("stores count = %d, want %d for Alder only", len(parsed.Stores), wantCount)
	}
	foundAlder := false
	for _, st := range parsed.Stores {
		if st.ID == birchStoreID {
			t.Fatalf("listed Birch store id %q", birchStoreID)
		}
		if st.ID == alderStoreID {
			foundAlder = true
		}
	}
	if !foundAlder {
		t.Fatalf("Alder store %q missing from list", alderStoreID)
	}
}

func TestStoresHandlers(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{
		{
			name: "GET /api/stores empty household",
			httpExchange: httpExchange{
				method:         http.MethodGet,
				url:            "/api/stores",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.stores", value: []any{}},
					{path: "$.lookupsEnabled", value: false},
					{path: "$.canConnect", value: false},
				},
			},
		},
		{
			name: "POST /api/stores creates",
			httpExchange: httpExchange{
				method:         http.MethodPost,
				url:            "/api/stores",
				body:           `{"name":"  Smith's  "}`,
				expectedStatus: http.StatusCreated,
				assertions: []assertion{
					{path: "$.name", value: "Smith's"},
					{path: "$.kind", value: "physical"},
					{path: "$.position", value: float64(0)},
				},
			},
		},
		{
			name: "POST validation rejects empty name",
			httpExchange: httpExchange{
				method:         http.MethodPost,
				url:            "/api/stores",
				body:           `{"name":""}`,
				expectedStatus: http.StatusBadRequest,
				bodyContains:   []string{`"field":"name"`},
			},
		},
		{
			name: "POST duplicate name case-insensitive",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				seedFixtureStoreExact(t, env.DB, hid, "Kroger Q7", "kroger q7")
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				url:            "/api/stores",
				body:           `{"name":"kroger q7"}`,
				expectedStatus: http.StatusConflict,
				bodyContains:   []string{`"code":"store_name_taken"`, `"field":"name"`},
			},
		},
		{
			name: "POST second kroger link rejected",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				when := time.Now().UTC().Format(time.RFC3339Nano)
				_, err := env.DB.Exec(`
					INSERT INTO stores (id, household_id, name, name_key, kind, linked_provider, location_id, location_chain, position, created_at, updated_at)
					VALUES ('linked-a', ?, 'Linked A', 'linked a', 'physical', 'kroger', '12345678', 'KROGER', 0, ?, ?)`, hid, when, when)
				if err != nil {
					t.Fatal(err)
				}
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				url:            "/api/stores",
				body:           `{"name":"Other Cart","linkedProvider":"kroger","locationId":"87654321","locationChain":"KROGER"}`,
				expectedStatus: http.StatusConflict,
				bodyContains:   []string{`"code":"store_already_linked"`},
			},
		},
		{
			name: "PUT order conflict on stale permutation",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				seedFixtureStore(t, env.DB, hid, "Alpha Q7")
				seedFixtureStore(t, env.DB, hid, "Beta Q7")
				seedFixtureStore(t, env.DB, hid, "Gamma Q7")
			},
			httpExchange: httpExchange{
				method:         http.MethodGet,
				url:            "/api/stores",
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				ids := listStoreIDs(t, env)
				if len(ids) != 3 {
					t.Fatalf("stores %d", len(ids))
				}
				handler := handlerFromEnv(env)
				executeExchange(t, handler, httpExchange{
					method:         http.MethodPut,
					url:            "/api/stores/order",
					body:           `{"storeIds":["` + ids[1] + `","` + ids[0] + `"]}`,
					expectedStatus: http.StatusConflict,
					bodyContains:   []string{`"code":"conflict"`},
				})
			},
		},
		{
			name: "PUT order not found on foreign or missing id",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				seedFixtureStore(t, env.DB, hid, "Alpha Q7")
				seedFixtureStore(t, env.DB, hid, "Beta Q7")
			},
			httpExchange: httpExchange{
				method:         http.MethodPut,
				url:            "/api/stores/order",
				body:           `{"storeIds":["missing-id"]}`,
				expectedStatus: http.StatusNotFound,
				bodyContains:   []string{`"code":"not_found"`},
			},
		},
		{
			name: "PUT order not found when list includes deleted store id",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				seedFixtureStore(t, env.DB, hid, "Keep Q7")
				seedFixtureStore(t, env.DB, hid, "Remove Q7")
			},
			httpExchange: httpExchange{
				method:         http.MethodGet,
				url:            "/api/stores",
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				ids := listStoreIDs(t, env)
				if len(ids) != 2 {
					t.Fatalf("stores %d", len(ids))
				}
				removed := ids[1]
				keep := ids[0]
				if _, err := env.DB.Exec(`DELETE FROM stores WHERE id = ?`, removed); err != nil {
					t.Fatal(err)
				}
				handler := handlerFromEnv(env)
				executeExchange(t, handler, httpExchange{
					method:         http.MethodPut,
					url:            "/api/stores/order",
					body:           `{"storeIds":["` + keep + `","` + removed + `"]}`,
					expectedStatus: http.StatusNotFound,
					bodyContains:   []string{`"code":"not_found"`},
				})
			},
		},
		{
			name: "PUT order duplicate store ids validation",
			setup: func(env testEnv) {
				hid := primaryScope(t, env.DB).HouseholdID()
				seedFixtureStore(t, env.DB, hid, "Dup Order Q7")
			},
			afterRequest: func(env testEnv) {
				id := listStoreIDs(t, env)[0]
				handler := handlerFromEnv(env)
				executeExchange(t, handler, httpExchange{
					method:         http.MethodPut,
					url:            "/api/stores/order",
					body:           `{"storeIds":["` + id + `","` + id + `"]}`,
					expectedStatus: http.StatusBadRequest,
					bodyContains:   []string{`"code":"validation"`, `"field":"storeIds"`},
				})
			},
			httpExchange: httpExchange{
				method:         http.MethodGet,
				url:            "/api/stores",
				expectedStatus: http.StatusOK,
			},
		},
	})
}

func TestStorePatchRenameAndUnlink(t *testing.T) {
	var storeID string
	runHandlerTests(t, []handlerTestCase{{
		name: "PATCH rename and unlink",
		setup: func(env testEnv) {
			hid := primaryScope(t, env.DB).HouseholdID()
			when := time.Now().UTC().Format(time.RFC3339Nano)
			storeID = uuid.NewString()
			_, err := env.DB.Exec(`
				INSERT INTO stores (id, household_id, name, name_key, kind, linked_provider, location_id, location_chain, position, created_at, updated_at)
				VALUES (?, ?, 'Linked Q7', 'linked q7', 'physical', 'kroger', '12345678', 'KROGER', 0, ?, ?)`, storeID, hid, when, when)
			if err != nil {
				t.Fatal(err)
			}
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			url:            "/api/stores",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			handler := handlerFromEnv(env)
			executeExchange(t, handler, httpExchange{
				method:         http.MethodPatch,
				url:            "/api/stores/" + storeID,
				body:           `{"name":"Renamed Market Q7"}`,
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.name", value: "Renamed Market Q7"},
				},
			})
			executeExchange(t, handler, httpExchange{
				method:         http.MethodPatch,
				url:            "/api/stores/" + storeID,
				body:           `{"linkedProvider":null}`,
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.linkedProvider", value: nil},
				},
			})
			executeExchange(t, handler, httpExchange{
				method:         http.MethodPatch,
				url:            "/api/stores/" + storeID,
				body:           `{"linkedProvider":123}`,
				expectedStatus: http.StatusBadRequest,
			})
		},
	}})
}

func TestStoreRemovalPreviewMatchesDelete(t *testing.T) {
	var removeID string
	runHandlerTests(t, []handlerTestCase{{
		name: "preview counts match delete effects",
		setup: func(env testEnv) {
			hid := primaryScope(t, env.DB).HouseholdID()
			id := seedFixtureStore(t, env.DB, hid, "Remove Me Q7")
			removeID = id
			seedFixtureStore(t, env.DB, hid, "Other Shop Q7")
			when := time.Now().UTC().Format(time.RFC3339Nano)
			future := time.Now().UTC().Add(24 * time.Hour).Format(time.RFC3339Nano)
			_, err := env.DB.Exec(`
				INSERT INTO household_settings (household_id, key, value) VALUES (?, 'default_store_id', ?)
				ON CONFLICT(household_id, key) DO UPDATE SET value = excluded.value`, hid, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`INSERT INTO products (id, name) VALUES ('prod-q7', 'Synthetic Q7')`)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO items (id, user_id, product_id, household_id) VALUES ('item-open', 'user-1', 'prod-q7', ?)`, hid)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO shopping_list_items (id, household_id, item_id, user_id, quantity, source, created_at, run_store_id)
				VALUES ('line-open', ?, 'item-open', 'user-1', 1, 'manual', '2026-01-01T00:00:00Z', ?)`, hid, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO shopping_list_items (id, household_id, item_id, user_id, quantity, source, created_at, run_store_id, purchased_at)
				VALUES ('line-bought', ?, 'item-open', 'user-1', 1, 'manual', '2026-01-01T00:00:00Z', ?, '2026-01-02T00:00:00Z')`, hid, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO store_trips (id, household_id, product_id, store_id, store_name, store_name_key, kind, occurred_at)
				VALUES ('trip-q7', ?, 'prod-q7', ?, 'Remove Me Q7', 'remove me q7', 'bought', '2026-01-01T00:00:00Z')`, hid, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO product_stores (household_id, product_id, store_id, state, is_usual, set_by_user_id, set_at)
				VALUES (?, 'prod-q7', ?, 'carries', 1, 'user-1', '2026-01-01T00:00:00Z')`, hid, id)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO store_availability (
					household_id, store_id, product_id, location_id, status, checked_at, status_expires_at
				) VALUES (?, ?, 'prod-q7', '12345678', 'carried', ?, ?)`, hid, id, when, future)
			if err != nil {
				t.Fatal(err)
			}
			_, err = env.DB.Exec(`
				INSERT INTO store_checks (
					household_id, store_id, state, trigger, started_at, lease_until, checked_count, found_count, total_count
				) VALUES (?, ?, 'done', 'manual', ?, ?, 1, 1, 1)`, hid, id, when, future)
			if err != nil {
				t.Fatal(err)
			}
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			url:            "/api/stores",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			id := removeID
			if id == "" {
				t.Fatal("missing store id")
			}
			handler := handlerFromEnv(env)
			executeExchange(t, handler, httpExchange{
				method:         http.MethodGet,
				url:            "/api/stores/" + id + "/removal-preview",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.runOverrides", value: float64(1)},
					{path: "$.usualChoices", value: float64(1)},
					{path: "$.personChoices", value: float64(1)},
					{path: "$.checkedItems", value: float64(1)},
					{path: "$.tripsKept", value: float64(1)},
					{path: "$.isDefault", value: true},
					{path: "$.openLines", value: float64(1)},
					{path: "$.openLinesNext[0].storeId", value: nil},
					{path: "$.openLinesNext[0].count", value: float64(1)},
				},
			})
			executeExchange(t, handler, httpExchange{
				method:         http.MethodDelete,
				url:            "/api/stores/" + id,
				expectedStatus: http.StatusNoContent,
			})
			hid := primaryScope(t, env.DB).HouseholdID()
			// Rows for a removed store are not exposed by any endpoint, so the cascade is checked directly.
			var avail, checks, choices, overrides int
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM store_availability WHERE store_id = ?`, id).Scan(&avail); err != nil || avail != 0 {
				t.Fatalf("availability left %d err %v", avail, err)
			}
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM store_checks WHERE store_id = ?`, id).Scan(&checks); err != nil || checks != 0 {
				t.Fatalf("store_checks left %d err %v", checks, err)
			}
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM product_stores WHERE store_id = ?`, id).Scan(&choices); err != nil || choices != 0 {
				t.Fatalf("product_stores left %d", choices)
			}
			if err := env.DB.QueryRow(`
				SELECT COUNT(*) FROM shopping_list_items WHERE household_id = ? AND run_store_id = ?`, hid, id).Scan(&overrides); err != nil || overrides != 0 {
				t.Fatalf("run overrides left %d", overrides)
			}
			// not exposed by any endpoint: the stored default survives in settings even though the list hides a missing store
			var defaultRows int
			if err := env.DB.QueryRow(`
				SELECT COUNT(*) FROM household_settings WHERE household_id = ? AND key = 'default_store_id' AND value = ?`, hid, id).Scan(&defaultRows); err != nil || defaultRows != 0 {
				t.Fatalf("default still set %d", defaultRows)
			}
			// not exposed by any endpoint: trips of a removed store
			var trips int
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM store_trips WHERE store_id = ?`, id).Scan(&trips); err != nil || trips != 1 {
				t.Fatalf("trips kept %d err %v", trips, err)
			}
		},
	}})
}

func TestStoreOrderAndDefault(t *testing.T) {
	var first, second string
	runHandlerTests(t, []handlerTestCase{{
		name: "order and default",
		setup: func(env testEnv) {
			hid := primaryScope(t, env.DB).HouseholdID()
			first = seedFixtureStore(t, env.DB, hid, "First Q7")
			second = seedFixtureStore(t, env.DB, hid, "Second Q7")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			url:            "/api/stores",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			handler := handlerFromEnv(env)
			executeExchange(t, handler, httpExchange{
				method:         http.MethodPut,
				url:            "/api/stores/order",
				body:           `{"storeIds":["` + second + `","` + first + `"]}`,
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.stores[0].id", value: second},
				},
			})
			executeExchange(t, handler, httpExchange{
				method:         http.MethodPut,
				url:            "/api/stores/default",
				body:           `{"storeId":"` + second + `"}`,
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.defaultStoreId", value: second},
				},
			})
		},
	}})
}

// listStoreIDs returns the store ids GET /api/stores lists, in list order.
func listStoreIDs(t *testing.T, env testEnv) []string {
	t.Helper()
	rec := httptest.NewRecorder()
	handlerFromEnv(env).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/stores", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/stores status %d body %s", rec.Code, rec.Body.String())
	}
	var parsed struct {
		Stores []struct {
			ID string `json:"id"`
		} `json:"stores"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("decode stores list: %v", err)
	}
	ids := make([]string, 0, len(parsed.Stores))
	for _, st := range parsed.Stores {
		ids = append(ids, st.ID)
	}
	return ids
}

func countListedStores(t *testing.T, fx *twoHouseholds) int {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/stores", nil)
	stampHousehold(t, req, fx.Alder)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/stores status %d body %s", rec.Code, rec.Body.String())
	}
	var parsed struct {
		Stores []struct{} `json:"stores"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("decode stores list: %v", err)
	}
	return len(parsed.Stores)
}

func TestStoreLinkToKrogerWithoutLocation(t *testing.T) {
	var smiths, macys string
	runHandlerTests(t, []handlerTestCase{{
		name: "link without location, second link refused, unlink",
		setup: func(env testEnv) {
			hid := primaryScope(t, env.DB).HouseholdID()
			smiths = seedFixtureStore(t, env.DB, hid, "Smiths")
			macys = seedFixtureStore(t, env.DB, hid, "Maceys")
		},
		httpExchange: httpExchange{method: http.MethodGet, url: "/api/stores", expectedStatus: http.StatusOK},
		afterRequest: func(env testEnv) {
			handler := handlerFromEnv(env)
			executeExchange(t, handler, httpExchange{
				method: http.MethodPatch, url: "/api/stores/" + smiths,
				body: `{"linkedProvider":"kroger"}`, expectedStatus: http.StatusOK,
				assertions: []assertion{{path: "$.linkedProvider", value: "kroger"}},
			})
			executeExchange(t, handler, httpExchange{
				method: http.MethodPatch, url: "/api/stores/" + macys,
				body: `{"linkedProvider":"kroger"}`, expectedStatus: http.StatusConflict,
			})
			executeExchange(t, handler, httpExchange{
				method: http.MethodPatch, url: "/api/stores/" + macys,
				body: `{"linkedProvider":"kroger","locationId":"12345678"}`, expectedStatus: http.StatusBadRequest,
			})
			executeExchange(t, handler, httpExchange{
				method: http.MethodPatch, url: "/api/stores/" + smiths,
				body: `{"linkedProvider":null}`, expectedStatus: http.StatusOK,
				assertions: []assertion{{path: "$.linkedProvider", value: nil}},
			})
			executeExchange(t, handler, httpExchange{
				method: http.MethodPatch, url: "/api/stores/" + macys,
				body: `{"linkedProvider":"kroger"}`, expectedStatus: http.StatusOK,
			})
		},
	}})
}

func TestStoreLinkRefusedForMember(t *testing.T) {
	e := setupKrogerConnectGateEnv(t)
	id := seedFixtureStore(t, e.db, e.house, "Smiths")
	rec := e.member.authed(http.MethodPatch, "/api/stores/"+id, map[string]any{"linkedProvider": "kroger"})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member link status %d body %s", rec.Code, rec.Body.String())
	}
	var linked sql.NullString
	if err := e.db.QueryRow(`SELECT linked_provider FROM stores WHERE id = ?`, id).Scan(&linked); err != nil || linked.Valid {
		t.Fatalf("store linked after refusal: %v %v", linked, err)
	}
	rec = e.owner.authed(http.MethodPatch, "/api/stores/"+id, map[string]any{"linkedProvider": "kroger"})
	if rec.Code != http.StatusOK {
		t.Fatalf("owner link status %d body %s", rec.Code, rec.Body.String())
	}
}

func TestStoreLocationChangeRefusedForMember(t *testing.T) {
	e := setupKrogerConnectGateEnv(t)
	id := seedFixtureStore(t, e.db, e.house, "Smiths")
	when := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := e.db.Exec(`UPDATE stores SET linked_provider = 'kroger', location_id = '70100123', location_chain = 'Kroger' WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Exec(`INSERT INTO store_availability (household_id, store_id, product_id, location_id, status, checked_at, status_expires_at)
		VALUES (?, ?, 'prod-1', '70100123', 'carried', ?, ?)`, e.house, id, when, when); err != nil {
		t.Fatal(err)
	}
	body := map[string]any{"locationId": "01400441", "locationChain": "Smiths"}

	rec := e.member.authed(http.MethodPatch, "/api/stores/"+id, body)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member location status %d body %s", rec.Code, rec.Body.String())
	}
	var locID, locChain string
	if err := e.db.QueryRow(`SELECT location_id, location_chain FROM stores WHERE id = ?`, id).Scan(&locID, &locChain); err != nil {
		t.Fatal(err)
	}
	if locID != "70100123" || locChain != "Kroger" {
		t.Fatalf("location changed after refusal: %s %s", locID, locChain)
	}
	var cached int
	if err := e.db.QueryRow(`SELECT COUNT(*) FROM store_availability WHERE store_id = ?`, id).Scan(&cached); err != nil || cached != 1 {
		t.Fatalf("availability rows after refusal = %d (%v), want 1", cached, err)
	}

	rec = e.owner.authed(http.MethodPatch, "/api/stores/"+id, body)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner location status %d body %s", rec.Code, rec.Body.String())
	}
	var got struct {
		LocationID    string `json:"locationId"`
		LocationChain string `json:"locationChain"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || got.LocationID != "01400441" || got.LocationChain != "Smiths" {
		t.Fatalf("owner location response %s (%v)", rec.Body.String(), err)
	}
}

func TestStoreCreateLinkedRefusedForMember(t *testing.T) {
	e := setupKrogerConnectGateEnv(t)
	countStores := func() int {
		var n int
		if err := e.db.QueryRow(`SELECT COUNT(*) FROM stores WHERE household_id = ?`, e.house).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := countStores()
	for _, body := range []map[string]any{
		{"name": "Smiths", "kind": "physical", "linkedProvider": "kroger"},
		{"name": "Smiths", "kind": "physical", "locationId": "01400441", "locationChain": "Smiths"},
	} {
		rec := e.member.authed(http.MethodPost, "/api/stores", body)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "forbidden_role") {
			t.Fatalf("member linked create status %d body %s", rec.Code, rec.Body.String())
		}
	}
	if got := countStores(); got != before {
		t.Fatalf("stores after refused creates = %d, want %d", got, before)
	}

	rec := e.member.authed(http.MethodPost, "/api/stores", map[string]any{"name": "Costco", "kind": "physical"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("member plain create status %d body %s", rec.Code, rec.Body.String())
	}
	rec = e.owner.authed(http.MethodPost, "/api/stores", map[string]any{"name": "Smiths", "kind": "physical", "linkedProvider": "kroger"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("owner linked create status %d body %s", rec.Code, rec.Body.String())
	}
	var linked sql.NullString
	if err := e.db.QueryRow(`SELECT linked_provider FROM stores WHERE household_id = ? AND name = 'Smiths'`, e.house).Scan(&linked); err != nil || linked.String != "kroger" {
		t.Fatalf("owner store linked = %v (%v)", linked, err)
	}
}

func TestStoreCartLinkMovesInOneRequest(t *testing.T) {
	var smiths, maceys, gone string
	linked := func(id string, value any) assertion {
		return assertion{path: `$.stores[?(@.id=="` + id + `")].linkedProvider`, value: []any{value}}
	}
	runHandlerTests(t, []handlerTestCase{{
		name: "moveLink moves the link; a move to a missing store leaves it in place",
		setup: func(env testEnv) {
			hid := primaryScope(t, env.DB).HouseholdID()
			smiths = seedFixtureStore(t, env.DB, hid, "Smiths")
			maceys = seedFixtureStore(t, env.DB, hid, "Maceys")
			gone = seedFixtureStore(t, env.DB, hid, "Gone")
		},
		httpExchange: httpExchange{method: http.MethodGet, url: "/api/stores", expectedStatus: http.StatusOK},
		afterRequest: func(env testEnv) {
			exchanges(
				httpExchange{
					method: http.MethodPatch, url: "/api/stores/" + smiths,
					body: `{"linkedProvider":"kroger","locationId":"70100123","locationChain":"Kroger"}`, expectedStatus: http.StatusOK,
				},
				httpExchange{
					method: http.MethodPatch, url: "/api/stores/" + maceys,
					body: `{"linkedProvider":"kroger"}`, expectedStatus: http.StatusConflict,
				},
				httpExchange{
					method: http.MethodPatch, url: "/api/stores/" + maceys,
					body: `{"linkedProvider":"kroger","moveLink":true}`, expectedStatus: http.StatusOK,
					assertions: []assertion{{path: "$.linkedProvider", value: "kroger"}},
				},
				httpExchange{
					method: http.MethodGet, url: "/api/stores", expectedStatus: http.StatusOK,
					assertions: []assertion{linked(smiths, nil), linked(maceys, "kroger")},
				},
				httpExchange{method: http.MethodDelete, url: "/api/stores/" + gone, expectedStatus: http.StatusNoContent},
				httpExchange{
					method: http.MethodPatch, url: "/api/stores/" + gone,
					body: `{"linkedProvider":"kroger","moveLink":true}`, expectedStatus: http.StatusNotFound,
				},
				httpExchange{
					method: http.MethodGet, url: "/api/stores", expectedStatus: http.StatusOK,
					assertions: []assertion{linked(maceys, "kroger")},
				},
			)(env)
		},
	}})
}
