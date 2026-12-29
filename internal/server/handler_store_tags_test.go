package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func seedTagFixtures(env testEnv) {
	hid := primaryScope(env.T, env.DB).HouseholdID()
	insertFixtureStore(env.T, env.DB, hid, "tag-store-a", "Costco", "costco")
	insertFixtureStore(env.T, env.DB, hid, "tag-store-b", "Walmart", "walmart")
	insertFixtureStore(env.T, env.DB, hid, "tag-store-c", "Aldi", "aldi")
	mustExec(env, `INSERT INTO products (id, name) VALUES ('tag-prod', 'Ground beef')`)
	insertGroup(env, "tag-group", "Beef")
	insertMember(env, "tag-group", "tag-prod")
}

func expectRowCount(env testEnv, query string, want int) {
	env.T.Helper()
	var got int
	if err := env.DB.QueryRow(query).Scan(&got); err != nil || got != want {
		env.T.Fatalf("%s: got %d (err %v), want %d", query, got, err, want)
	}
}

func ids(list ...string) string {
	b, _ := json.Marshal(map[string][]string{"storeIds": list})
	return string(b)
}

func TestStoreTagHandlers(t *testing.T) {
	seed := seedTagFixtures
	runHandlerTests(t, []handlerTestCase{
		{
			name:  "product tags round-trip and clear",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/products/tag-prod/stores",
				body:           ids("tag-store-a", "tag-store-b"),
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.storeIds[0]", value: "tag-store-a"},
					{path: "$.storeIds[1]", value: "tag-store-b"},
				},
			},
			afterRequest: exchanges(
				httpExchange{
					method: http.MethodGet, url: "/api/products/tag-prod/stores",
					expectedStatus: http.StatusOK,
					assertions:     []assertion{{path: "$.storeIds[1]", value: "tag-store-b"}},
				},
				httpExchange{
					method: http.MethodPut, url: "/api/products/tag-prod/stores",
					body: ids(), expectedStatus: http.StatusOK,
					assertions: []assertion{{path: "$.storeIds", value: []any{}}},
				},
			),
		},
		{
			name:  "group tags round-trip and effective stores add the group's",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/groups/tag-group/stores",
				body:           ids("tag-store-b"),
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.storeIds[0]", value: "tag-store-b"}},
			},
			afterRequest: exchanges(
				httpExchange{
					method: http.MethodGet, url: "/api/groups/tag-group/stores",
					expectedStatus: http.StatusOK,
					assertions:     []assertion{{path: "$.storeIds[0]", value: "tag-store-b"}},
				},
				httpExchange{
					method: http.MethodPut, url: "/api/products/tag-prod/stores",
					body:           ids("tag-store-a"),
					expectedStatus: http.StatusOK,
					assertions: []assertion{
						{path: "$.storeIds[0]", value: "tag-store-a"},
						{path: "$.groupStoreIds[0]", value: "tag-store-b"},
						{path: "$.effectiveStoreIds[0]", value: "tag-store-a"},
						{path: "$.effectiveStoreIds[1]", value: "tag-store-b"},
					},
				},
			),
		},
		{
			name:  "removing a store deletes its product and group tags",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/products/tag-prod/stores",
				body:           ids("tag-store-a", "tag-store-b"),
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				handler := handlerFromEnv(env)
				executeExchange(env.T, handler, httpExchange{
					method: http.MethodPut, url: "/api/groups/tag-group/stores",
					body:           ids("tag-store-a", "tag-store-c"),
					expectedStatus: http.StatusOK,
				})
				executeExchange(env.T, handler, httpExchange{
					method: http.MethodDelete, url: "/api/stores/tag-store-a",
					expectedStatus: http.StatusNoContent,
				})
				// Rows for a removed store are hidden by the read joins, so check the tables directly.
				expectRowCount(env, `SELECT COUNT(*) FROM product_stores WHERE store_id = 'tag-store-a'`, 0)
				expectRowCount(env, `SELECT COUNT(*) FROM group_stores WHERE store_id = 'tag-store-a'`, 0)
				expectRowCount(env, `SELECT COUNT(*) FROM product_stores WHERE store_id = 'tag-store-b'`, 1)
				expectRowCount(env, `SELECT COUNT(*) FROM group_stores WHERE store_id = 'tag-store-c'`, 1)
			},
		},
		{
			name:  "deleting a group deletes its store tags",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/groups/tag-group/stores",
				body:           ids("tag-store-a"),
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				expectRowCount(env, `SELECT COUNT(*) FROM group_stores WHERE group_id = 'tag-group'`, 1)
				executeExchange(env.T, handlerFromEnv(env), httpExchange{
					method: http.MethodDelete, url: "/api/groups/tag-group",
					expectedStatus: http.StatusNoContent,
				})
				expectRowCount(env, `SELECT COUNT(*) FROM group_stores WHERE group_id = 'tag-group'`, 0)
			},
		},
		{
			name:  "unknown store id is refused and nothing is written",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/products/tag-prod/stores",
				body:           ids("tag-store-a", "no-such-store"),
				expectedStatus: http.StatusNotFound,
			},
			afterRequest: exchanges(httpExchange{
				method: http.MethodGet, url: "/api/products/tag-prod/stores",
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.storeIds", value: []any{}}},
			}),
		},
		{
			name:  "repeated store id is a validation error",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodPut, url: "/api/groups/tag-group/stores",
				body:           ids("tag-store-a", "tag-store-a"),
				expectedStatus: http.StatusBadRequest,
				bodyContains:   []string{`"field":"storeIds"`},
			},
		},
		{
			name:  "unknown product and group are 404",
			setup: seed,
			httpExchange: httpExchange{
				method: http.MethodGet, url: "/api/products/missing/stores",
				expectedStatus: http.StatusNotFound,
			},
			afterRequest: exchanges(httpExchange{
				method: http.MethodPut, url: "/api/groups/missing/stores",
				body: ids(), expectedStatus: http.StatusNotFound,
			}),
		},
	})
}

func decodeIDs(t *testing.T, body []byte, key string) []string {
	t.Helper()
	var parsed map[string][]string
	if err := json.Unmarshal(body, &parsed); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
	return parsed[key]
}

func tagRequest(t *testing.T, fx *twoHouseholds, h fixtureHousehold, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	stampHousehold(t, req, h)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	return rec
}

// checkProductTagsScoped: Alder cannot tag a product with Birch's store, and
// Birch's own tags stay out of Alder's reads.
func checkProductTagsScoped(t *testing.T, fx *twoHouseholds) {
	t.Helper()
	alderStore := seedFixtureStore(t, fx.DB, fx.Alder.ID, "Alder Mart")
	birchStore := seedFixtureStore(t, fx.DB, fx.Birch.ID, "Birch Mart")
	path := "/api/products/" + fx.Alder.ProductID + "/stores"

	rec := tagRequest(t, fx, fx.Alder, http.MethodPut, path, `{"storeIds":["`+alderStore+`","`+birchStore+`"]}`)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("PUT with foreign store status %d body %s", rec.Code, rec.Body.String())
	}
	assertNoLeak(t, rec.Body.Bytes(), fx.Birch)
	rec = tagRequest(t, fx, fx.Alder, http.MethodGet, path, "")
	if got := decodeIDs(t, rec.Body.Bytes(), "storeIds"); len(got) != 0 {
		t.Fatalf("a refused write left tags %v", got)
	}

	if rec := tagRequest(t, fx, fx.Birch, http.MethodPut, path, `{"storeIds":["`+birchStore+`"]}`); rec.Code != http.StatusOK {
		t.Fatalf("Birch PUT status %d body %s", rec.Code, rec.Body.String())
	}
	rec = tagRequest(t, fx, fx.Alder, http.MethodGet, path, "")
	if got := decodeIDs(t, rec.Body.Bytes(), "effectiveStoreIds"); len(got) != 0 {
		t.Fatalf("Alder sees Birch's tags %v", got)
	}
	assertNoLeak(t, rec.Body.Bytes(), fx.Birch)
}

// checkGroupTagsForeignGroup: Alder cannot read or tag Birch's group.
func checkGroupTagsForeignGroup(t *testing.T, fx *twoHouseholds) {
	t.Helper()
	alderStore := seedFixtureStore(t, fx.DB, fx.Alder.ID, "Alder Mart")
	if _, err := fx.DB.Exec(`
		INSERT OR IGNORE INTO product_groups (id, user_id, household_id, name, name_key, rule)
		VALUES ('birch-group-q', ?, ?, 'Birch Beef', 'birch beef', 'same_as_ran_out')`,
		fx.Birch.ID, fx.Birch.ID); err != nil {
		t.Fatal(err)
	}
	path := "/api/groups/birch-group-q/stores"
	for _, tc := range []struct{ method, body string }{
		{http.MethodGet, ""},
		{http.MethodPut, `{"storeIds":["` + alderStore + `"]}`},
	} {
		rec := tagRequest(t, fx, fx.Alder, tc.method, path, tc.body)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s %s status %d body %s", tc.method, path, rec.Code, rec.Body.String())
		}
		assertNoLeak(t, rec.Body.Bytes(), fx.Birch)
	}
	rec := tagRequest(t, fx, fx.Birch, http.MethodGet, path, "")
	if got := decodeIDs(t, rec.Body.Bytes(), "storeIds"); len(got) != 0 {
		t.Fatalf("a refused write tagged Birch's group: %v", got)
	}
}
