package server

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/cart/carttest"
)

func tagProductForStore(env testEnv, productID, storeID string) {
	env.T.Helper()
	hid := primaryScope(env.T, env.DB).HouseholdID()
	if _, err := env.DB.Exec(`
		INSERT INTO product_stores (household_id, product_id, store_id, state, is_usual, set_by_user_id, set_at)
		VALUES (?, ?, ?, 'carries', 0, 'user-1', ?)`,
		hid, productID, storeID, time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		env.T.Fatal(err)
	}
}

func TestShoppingListStoreTags(t *testing.T) {
	var recorder carttest.Calls
	runHandlerTests(t, []handlerTestCase{
		{
			name: "lines list the stores that carry them and untagged lines omit the field",
			setup: func(env testEnv) {
				seedMixedStoreExportFixtures(env, nil)
				tagProductForStore(env, "prod-cart", "store-kroger")
				tagProductForStore(env, "prod-cart", "store-costco")
			},
			httpExchange: httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK},
			afterRequest: func(env testEnv) {
				raw := exchangeJSON(env.T, handlerFromEnv(env), http.MethodGet, "/api/shopping-list", "", http.StatusOK)
				var rows []map[string]any
				if err := json.Unmarshal(raw, &rows); err != nil {
					env.T.Fatal(err)
				}
				seen := 0
				for _, row := range rows {
					switch row["itemId"] {
					case "item-cart":
						seen++
						ids, _ := row["storeIds"].([]any)
						if len(ids) != 2 || ids[0] != "store-kroger" || ids[1] != "store-costco" {
							env.T.Fatalf("item-cart storeIds = %#v", row["storeIds"])
						}
					case "item-loose":
						seen++
						if _, ok := row["storeIds"]; ok {
							env.T.Fatalf("untagged line has storeIds: %#v", row["storeIds"])
						}
					}
				}
				if seen != 2 {
					env.T.Fatalf("rows = %s", raw)
				}
			},
		},
		{
			name: "a household with no stores gets no storeIds anywhere",
			setup: func(env testEnv) {
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-plain", "Plain", "item-plain")
				insertManualShoppingItem(env.T, env.DB, "sli-plain", "user-1", "item-plain", 1)
			},
			httpExchange: httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK, bodyContains: []string{`"itemId":"item-plain"`}, bodyExcludes: []string{"storeIds"}},
		},
		{
			name: "send skips lines tagged only for other stores and includes untagged ones",
			setup: func(env testEnv) {
				seedMixedStoreExportFixtures(env, &recorder)
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-snack", "Snack", "item-snack")
				insertManualShoppingItem(env.T, env.DB, "sli-snack", "user-1", "item-snack", 1)
				if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "884-snack", "prod-snack", "global", ""); err != nil {
					env.T.Fatal(err)
				}
				tagProductForStore(env, "prod-snack", "store-costco")
				tagProductForStore(env, "prod-cart", "store-kroger")
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				path:           "/api/shopping-list/export",
				body:           `{"provider":"` + exportStoreProvider + `"}`,
				expectedStatus: http.StatusOK,
				bodyContains:   []string{`"itemId":"item-cart"`, `"itemId":"item-loose"`},
				bodyExcludes:   []string{`"itemId":"item-snack"`},
			},
			afterRequest: func(env testEnv) {
				if n := countCalls(recorder.Calls(), "Add"); n != 2 {
					env.T.Fatalf("Add calls = %d, want 2 (Smith's-tagged + untagged)", n)
				}
			},
		},
	})
}
