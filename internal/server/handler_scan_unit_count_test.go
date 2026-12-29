package server

import (
	"net/http"
	"testing"

	"github.com/Rhionin/stockbot/internal/scan"
)

func scanUnitCountIs(id string, want float64) httpExchange {
	return httpExchange{
		method:         "GET",
		path:           "/api/scans",
		query:          map[string]string{"userId": "user-1", "status": "pending"},
		expectedStatus: http.StatusOK,
		assertions: []assertion{
			{path: "$[0].id", value: id},
			{path: "$[0].unitCount", value: want},
		},
	}
}

func noScansStored() httpExchange {
	return httpExchange{
		method:         "GET",
		path:           "/api/scans",
		query:          map[string]string{"userId": "u1"},
		expectedStatus: http.StatusOK,
		assertions:     []assertion{{path: "$[0]", absent: true}},
	}
}

func TestScanUnitCountBounds(t *testing.T) {
	tooMany := `{"barcode":"111222333444","userId":"u1","unitCount":1000}`
	negative := `{"barcode":"111222333444","userId":"u1","unitCount":-1}`
	seed := func(env testEnv) {
		mustProduct(env, "p1", "Oats")
		insertPendingScanUnits(env, "s1", "p1", scan.StockIn, 2)
	}
	bad := func(method, path, body string) httpExchange {
		return httpExchange{method: method, path: path, body: body, expectedStatus: http.StatusBadRequest,
			assertions: []assertion{{path: "$.code", value: "unit_count_range"}}}
	}
	runHandlerTests(t, []handlerTestCase{
		{
			name:         "create above 999 is refused and stores nothing",
			setup:        setupProductWithBarcode("p1", "Oats", "Test", "111222333444"),
			httpExchange: bad("POST", "/api/scans", tooMany),
			afterRequest: exchanges(noScansStored()),
		},
		{
			name:         "create negative is refused and stores nothing",
			setup:        setupProductWithBarcode("p1", "Oats", "Test", "111222333444"),
			httpExchange: bad("POST", "/api/scans", negative),
			afterRequest: exchanges(noScansStored()),
		},
		{
			name:  "create at 999 works",
			setup: setupProductWithBarcode("p1", "Oats", "Test", "111222333444"),
			httpExchange: httpExchange{method: "POST", path: "/api/scans", expectedStatus: http.StatusCreated,
				body:       `{"barcode":"111222333444","userId":"u1","unitCount":999}`,
				assertions: []assertion{{path: "$.unitCount", value: float64(999)}}},
		},
		{
			name:  "create without a count keeps the default of 1",
			setup: setupProductWithBarcode("p1", "Oats", "Test", "111222333444"),
			httpExchange: httpExchange{method: "POST", path: "/api/scans", expectedStatus: http.StatusCreated,
				body:       `{"barcode":"111222333444","userId":"u1"}`,
				assertions: []assertion{{path: "$.unitCount", value: float64(1)}}},
		},
		{
			name:         "patch above 999 is refused and leaves the count",
			setup:        seed,
			httpExchange: bad("PATCH", "/api/scans/s1", `{"unitCount":1000}`),
			afterRequest: exchanges(scanUnitCountIs("s1", 2)),
		},
		{
			name:         "patch negative is refused and leaves the count",
			setup:        seed,
			httpExchange: bad("PATCH", "/api/scans/s1", `{"unitCount":-3}`),
			afterRequest: exchanges(scanUnitCountIs("s1", 2)),
		},
		{
			name:  "patch to 1 and 999 works",
			setup: seed,
			httpExchange: httpExchange{method: "PATCH", path: "/api/scans/s1", body: `{"unitCount":1}`,
				expectedStatus: http.StatusOK, assertions: []assertion{{path: "$.unitCount", value: float64(1)}}},
			afterRequest: exchanges(
				httpExchange{method: "PATCH", path: "/api/scans/s1", body: `{"unitCount":999}`,
					expectedStatus: http.StatusOK, assertions: []assertion{{path: "$.unitCount", value: float64(999)}}}),
		},
		{
			name:         "batch update above 999 is refused and leaves the count",
			setup:        seed,
			httpExchange: bad("POST", "/api/scans/batch-commit", `{"scanEntryIds":["s1"],"unitCount":1000}`),
			afterRequest: exchanges(scanUnitCountIs("s1", 2)),
		},
		{
			name:         "batch confirm with a negative count is refused and stocks nothing",
			setup:        seed,
			httpExchange: bad("POST", "/api/scans/batch-commit", `{"scanEntryIds":["s1"],"unitCount":-1,"commit":true}`),
			afterRequest: exchanges(
				scanUnitCountIs("s1", 2),
				httpExchange{method: "GET", path: "/api/scans", query: map[string]string{"userId": "user-1", "status": "pending"},
					expectedStatus: http.StatusOK, assertions: []assertion{{path: "$[0].id", value: "s1"}}},
			),
		},
		{
			name:  "batch confirm at 999 works",
			setup: seed,
			httpExchange: httpExchange{method: "POST", path: "/api/scans/batch-commit",
				body: `{"scanEntryIds":["s1"],"unitCount":999,"commit":true}`, expectedStatus: http.StatusOK,
				assertions: []assertion{{path: "$.committedIds[0]", value: "s1"}}},
		},
		{
			name: "a stored count above 999 fails the batch commit with a client code and stocks nothing",
			setup: func(env testEnv) {
				mustProduct(env, "p1", "Oats")
				insertPendingScanUnits(env, "big", "p1", scan.StockIn, 1000)
			},
			httpExchange: httpExchange{method: "POST", path: "/api/scans/batch-commit",
				body: `{"scanEntryIds":["big"],"commit":true}`, expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.failedCodes[0]", value: "unit_count_range"},
					{path: "$.committedIds[0]", absent: true},
				}},
			afterRequest: exchanges(httpExchange{method: "GET", path: "/api/inventory", expectedStatus: http.StatusOK,
				assertions: []assertion{{path: "$[0]", absent: true}}}),
		},
		{
			name: "a stored count above 999 fails the single commit with 400",
			setup: func(env testEnv) {
				mustProduct(env, "p1", "Oats")
				insertPendingScanUnits(env, "big", "p1", scan.StockIn, 1000)
			},
			httpExchange: bad("POST", "/api/scans/big/commit", ``),
			afterRequest: exchanges(httpExchange{method: "GET", path: "/api/inventory", expectedStatus: http.StatusOK,
				assertions: []assertion{{path: "$[0]", absent: true}}}),
		},
	})
}
