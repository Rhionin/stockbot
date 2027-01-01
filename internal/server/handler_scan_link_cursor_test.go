package server

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scan"
)

// TestScanLinkAdvancesScansCursor locks #1320: a client polling the queue with
// its last cursor must see a stock-out once someone links it to a product.
func TestScanLinkAdvancesScansCursor(t *testing.T) {
	seed := func(env testEnv) {
		for _, p := range []product.Product{
			{ID: "prod-stocked", Name: "Rolled Oats", Category: "Pantry", UnitOfMeasure: "bag"},
			{ID: "prod-new", Name: "Steel Cut Oats", Category: "Pantry", UnitOfMeasure: "bag"},
		} {
			if err := env.ProductStore.CreateProduct(context.Background(), p); err != nil {
				env.T.Fatal(err)
			}
		}
		mustExec(env, `INSERT INTO items (id, user_id, product_id) VALUES ('item-stocked', 'user-1', 'prod-stocked')`)
		direction := scan.StockOut
		if _, err := scan.NewQueue(env.DB).CreateScanEntry(context.Background(), primaryScope(env.T, env.DB), scan.ScanEntry{
			ID: "scan-out", UserID: "user-1", Barcode: "0049000000443", ScannedAt: time.Now(),
			Direction: &direction, UnitCount: 1, Status: scan.Pending,
		}); err != nil {
			env.T.Fatal(err)
		}
	}
	linkThenPoll := func(body, wantProduct string) func(env testEnv) {
		return func(env testEnv) {
			handler := handlerFromEnv(env)
			cursor, err := changes.Current(context.Background(), env.DB, primaryScope(env.T, env.DB).HouseholdID(), changes.ScopeScans)
			if err != nil {
				env.T.Fatal(err)
			}
			exchangeJSON(env.T, handler, http.MethodPatch, "/api/scans/scan-out", body, http.StatusOK)
			raw := exchangeJSON(env.T, handler, http.MethodGet, "/api/scans?since="+cursor, "", http.StatusOK)
			var got struct {
				Changed bool `json:"changed"`
				Scans   []struct {
					ID        string `json:"id"`
					ProductID string `json:"productId"`
				} `json:"scans"`
			}
			if err := json.Unmarshal(raw, &got); err != nil {
				env.T.Fatalf("decode %s: %v", raw, err)
			}
			if !got.Changed {
				env.T.Fatalf("since %s reported no change after the link: %s", cursor, raw)
			}
			for _, s := range got.Scans {
				if s.ID == "scan-out" && s.ProductID == wantProduct {
					return
				}
			}
			env.T.Fatalf("linked scan missing from since response: %s", raw)
		}
	}
	idle := httpExchange{method: "GET", path: "/api/scans", expectedStatus: http.StatusOK}
	runHandlerTests(t, []handlerTestCase{
		{
			name:         "linking to a product the household already stocks",
			setup:        seed,
			httpExchange: idle,
			afterRequest: linkThenPoll(`{"productId":"prod-stocked"}`, "prod-stocked"),
		},
		{
			name:         "linking to a product the link adds to the household",
			setup:        seed,
			httpExchange: idle,
			afterRequest: linkThenPoll(`{"productId":"prod-new"}`, "prod-new"),
		},
		{
			name:         "linking with a unit count in the same request",
			setup:        seed,
			httpExchange: idle,
			afterRequest: linkThenPoll(`{"productId":"prod-stocked","unitCount":2}`, "prod-stocked"),
		},
	})
}
