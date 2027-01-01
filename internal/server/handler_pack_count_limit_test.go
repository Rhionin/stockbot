package server

import (
	"net/http"
	"testing"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scan"
)

func seedPackProduct(pack int) func(env testEnv) {
	return func(env testEnv) {
		env.T.Helper()
		if err := env.ProductStore.CreateProduct(env.T.Context(), product.Product{
			ID: "prod-pack", Name: "Seltzer", Category: "Drinks", UnitOfMeasure: "can", PackCount: &pack,
		}); err != nil {
			env.T.Fatal(err)
		}
	}
}

func productPackIs(want float64) httpExchange {
	return httpExchange{method: "GET", path: "/api/products/prod-pack", expectedStatus: http.StatusOK,
		assertions: []assertion{{path: "$.packCount", value: want}}}
}

func TestProductPackCountUpperBound(t *testing.T) {
	refused := func(method, path, body string) httpExchange {
		return httpExchange{method: method, path: path, body: body, expectedStatus: http.StatusBadRequest,
			assertions: []assertion{{path: "$.error", value: product.PackCountMessage}}}
	}
	runHandlerTests(t, []handlerTestCase{
		{
			name:         "an edit above 999 is refused and keeps the stored pack count",
			setup:        seedPackProduct(6),
			httpExchange: refused("PUT", "/api/products/prod-pack", `{"name":"Seltzer","packCount":1000}`),
			afterRequest: exchanges(productPackIs(6)),
		},
		{
			name:         "an edit at 999 is saved",
			setup:        seedPackProduct(6),
			httpExchange: httpExchange{method: "PUT", path: "/api/products/prod-pack", body: `{"name":"Seltzer","packCount":999}`, expectedStatus: http.StatusOK},
			afterRequest: exchanges(productPackIs(999)),
		},
		{
			name:         "a create above 999 is refused",
			httpExchange: refused("POST", "/api/products", `{"name":"Seltzer","packCount":1000}`),
		},
		{
			name:         "a create whose size text names a pack above 999 is refused",
			httpExchange: refused("POST", "/api/products", `{"name":"Seltzer","size":"1000 x 12 fl oz"}`),
		},
		{
			name: "a create whose size text names a pack of 12 keeps it",
			httpExchange: httpExchange{method: "POST", path: "/api/products", body: `{"name":"Seltzer","size":"12 x 12 fl oz"}`,
				expectedStatus: http.StatusCreated, assertions: []assertion{{path: "$.packCount", value: float64(12)}}},
		},
	})
}

func TestUpstreamPackCountAboveBoundIsNotStored(t *testing.T) {
	seed := func(pack int) func(env testEnv) {
		return func(env testEnv) {
			grams := 10.0
			env.OpenFoodFacts.Seed("051000012349", &product.ProductSummary{
				ID: "051000012349", Name: "Mints", Category: "Candy",
				NetBaseValue: &grams, NetDimension: product.DimensionMass, PackCount: &pack,
			})
		}
	}
	scanIt := httpExchange{method: "POST", path: "/api/scans", body: `{"barcode":"051000012349","userId":"user-1"}`, expectedStatus: http.StatusCreated}
	packIs := func(want any) httpExchange {
		a := assertion{path: "$.packCount", value: want}
		if want == nil {
			a = assertion{path: "$.packCount", absent: true}
		}
		return httpExchange{method: "GET", path: "/api/products/051000012349", expectedStatus: http.StatusOK, assertions: []assertion{a}}
	}
	runHandlerTests(t, []handlerTestCase{
		{name: "an upstream pack above 999 is left off", setup: seed(5000), httpExchange: scanIt, afterRequest: exchanges(packIs(nil))},
		{name: "an upstream pack of 24 is kept", setup: seed(24), httpExchange: scanIt, afterRequest: exchanges(packIs(float64(24)))},
	})
}

func TestStockInPackMultiplicationBound(t *testing.T) {
	inventoryEmpty := httpExchange{method: "GET", path: "/api/inventory", expectedStatus: http.StatusOK,
		assertions: []assertion{{path: "$[0]", absent: true}}}
	stillPending := httpExchange{method: "GET", path: "/api/scans", query: map[string]string{"userId": "user-1", "status": "pending"},
		expectedStatus: http.StatusOK, assertions: []assertion{{path: "$[0].id", value: "s-pack"}}}
	onHand := func(want float64) httpExchange {
		return httpExchange{method: "GET", path: "/api/inventory", expectedStatus: http.StatusOK,
			assertions: []assertion{{path: "$[0].instanceCount", value: want}, {path: "$[1]", absent: true}}}
	}
	// storedPack writes the pack count straight to the row, as an older
	// server or an upstream import could have stored it before the bound.
	storedPack := func(pack int64, units int) func(env testEnv) {
		return func(env testEnv) {
			mustProduct(env, "prod-pack", "Seltzer")
			mustExec(env, `UPDATE products SET pack_count = ? WHERE id = 'prod-pack'`, pack)
			insertPendingScanUnits(env, "s-pack", "prod-pack", scan.StockIn, units)
		}
	}
	tooLarge := httpExchange{method: "POST", path: "/api/scans/s-pack/commit", expectedStatus: http.StatusBadRequest,
		assertions: []assertion{
			{path: "$.code", value: "unit_count_range"},
			{path: "$.error", value: "One scan can add at most 999 units. Lower the number scanned or the pack count."},
		}}
	runHandlerTests(t, []handlerTestCase{
		{
			name:         "a six-pack adds six units per scanned pack",
			setup:        storedPack(6, 2),
			httpExchange: httpExchange{method: "POST", path: "/api/scans/s-pack/commit", expectedStatus: http.StatusOK},
			afterRequest: exchanges(onHand(12)),
		},
		{
			name:         "exactly 999 units commits",
			setup:        storedPack(333, 3),
			httpExchange: httpExchange{method: "POST", path: "/api/scans/s-pack/commit", expectedStatus: http.StatusOK},
			afterRequest: exchanges(onHand(999)),
		},
		{
			name:         "a product above 999 units is refused, adds nothing and stays pending",
			setup:        storedPack(500, 2),
			httpExchange: tooLarge,
			afterRequest: exchanges(inventoryEmpty, stillPending),
		},
		{
			name:         "a stored pack count that would overflow is refused, not committed with zero units",
			setup:        storedPack(1<<62, 4),
			httpExchange: tooLarge,
			afterRequest: exchanges(inventoryEmpty, stillPending),
		},
		{
			name:  "a batch confirm above 999 units fails that scan with the unit count code",
			setup: storedPack(500, 2),
			httpExchange: httpExchange{method: "POST", path: "/api/scans/batch-commit",
				body: `{"scanEntryIds":["s-pack"],"commit":true}`, expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.failedCodes[0]", value: "unit_count_range"},
					{path: "$.committedIds[0]", absent: true},
				}},
			afterRequest: exchanges(inventoryEmpty, stillPending),
		},
	})
}
