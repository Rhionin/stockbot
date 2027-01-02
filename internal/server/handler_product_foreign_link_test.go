package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scan"
)

// TestForeignTypedProductCannotBeLinked locks #1298. The handler answers as
// the primary household; household Cedar owns a typed product. Pointing a
// barcode or a scan at Cedar's product must write nothing and must not make
// that product readable, while a shared catalog product stays linkable.
func TestForeignTypedProductCannotBeLinked(t *testing.T) {
	at := time.Date(2026, 7, 4, 12, 0, 0, 0, time.UTC)
	seed := func(t *testing.T) (http.Handler, testEnv) {
		handler, env := setupTestWithDB(t)
		cedar := cedarHousehold(t, env.DB)
		for _, p := range []product.Product{
			{ID: "prod-cedar", Name: "Cedar's granola", Category: "Pantry", UnitOfMeasure: "bag", Source: product.SourceUser},
			{ID: "prod-catalog", Name: "Catalog granola", Category: "Pantry", UnitOfMeasure: "bag", Source: product.SourceExternal},
		} {
			if err := env.ProductStore.CreateProduct(context.Background(), p); err != nil {
				t.Fatal(err)
			}
		}
		mustExec(env, `INSERT INTO items (id, user_id, household_id, product_id) VALUES ('item-cedar', 'user-2', ?, 'prod-cedar')`, cedar)
		exchangeJSON(t, handler, http.MethodGet, "/api/products/prod-cedar", "", http.StatusNotFound)
		seedLooseScan(env, "scan-out", "0012000000133", scan.StockOut, 1, nil, scan.Pending, at)
		seedLooseScan(env, "scan-flagged", "0012000000140", scan.StockIn, 1, nil, scan.Flagged, at)
		seedLooseScan(env, "scan-in", "0012000000157", scan.StockIn, 1, nil, scan.Pending, at)
		return handler, env
	}
	cases := []struct {
		name, method, path, body string
		refused                  int
		code                     string
		allowed                  int
	}{
		{"barcode override", http.MethodPost, "/api/products/overrides", `{"barcode":"0012000000164","productId":"%s"}`, http.StatusNotFound, "not_found", http.StatusCreated},
		{"stock-out link", http.MethodPatch, "/api/scans/scan-out", `{"productId":"%s","status":"pending"}`, http.StatusConflict, "link_target_gone", http.StatusOK},
		{"flagged scan resolve", http.MethodPatch, "/api/scans/scan-flagged", `{"productId":"%s","status":"pending"}`, http.StatusNotFound, "not_found", http.StatusOK},
		{"pending stock-in product change", http.MethodPatch, "/api/scans/scan-in", `{"productId":"%s"}`, http.StatusNotFound, "not_found", http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name+" refuses another household's typed product", func(t *testing.T) {
			handler, env := seed(t)
			before := domainSnapshot(t, env.DB)
			body := exchangeJSON(t, handler, tc.method, tc.path, fmt.Sprintf(tc.body, "prod-cedar"), tc.refused)
			var got struct {
				Code string `json:"code"`
			}
			if err := json.Unmarshal(body, &got); err != nil || got.Code != tc.code {
				t.Fatalf("code = %q (%v), want %s: %s", got.Code, err, tc.code, body)
			}
			if got := domainSnapshot(t, env.DB); got != before {
				t.Fatalf("refused link wrote rows:\n%s\nwant:\n%s", got, before)
			}
			exchangeJSON(t, handler, http.MethodGet, "/api/products/prod-cedar", "", http.StatusNotFound)
		})
		t.Run(tc.name+" still accepts a catalog product", func(t *testing.T) {
			handler, _ := seed(t)
			exchangeJSON(t, handler, tc.method, tc.path, fmt.Sprintf(tc.body, "prod-catalog"), tc.allowed)
		})
	}
}
