package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/scan"
)

// nameUnknownScan is what the queue does on one tap: create the product with
// the scanned barcode, point the scan at it, and return its id.
func nameUnknownScan(t *testing.T, handler http.Handler, scanID, barcode, name string) string {
	t.Helper()
	created := exchangeJSON(t, handler, http.MethodPost, "/api/products",
		`{"name":"`+name+`","barcode":"`+barcode+`"}`, http.StatusCreated)
	var product struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(created, &product); err != nil || product.ID == "" {
		t.Fatalf("product = %s (%v)", created, err)
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/products/overrides",
		`{"barcode":"`+barcode+`","productId":"`+product.ID+`"}`, http.StatusCreated)
	exchangeJSON(t, handler, http.MethodPatch, "/api/scans/"+scanID,
		`{"productId":"`+product.ID+`","status":"pending"}`, http.StatusOK)
	return product.ID
}

func TestNamedUnknownStockOutAddsAndMarksUsed(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	at := time.Date(2026, 5, 5, 10, 0, 0, 0, time.UTC)
	seedLooseScan(env, "scan-new", "011110000001", scan.StockOut, 2, nil, scan.Pending, at)

	productID := nameUnknownScan(t, handler, "scan-new", "011110000001", "Avocado oil")
	exchangeJSON(t, handler, http.MethodPost, "/api/scans/scan-new/commit", `{"backfill":true}`, http.StatusOK)

	var itemID string
	if err := env.DB.QueryRow(`SELECT id FROM items WHERE product_id = ?`, productID).Scan(&itemID); err != nil {
		t.Fatalf("item: %v", err)
	}
	history := exchangeJSON(t, handler, http.MethodGet, "/api/items/"+itemID+"/history", "", http.StatusOK)
	var view struct {
		OnHand float64 `json:"onHand"`
		Moves  []struct {
			Direction string  `json:"direction"`
			Quantity  float64 `json:"quantity"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(history, &view); err != nil {
		t.Fatal(err)
	}
	if view.OnHand != 0 || len(view.Moves) != 2 {
		t.Fatalf("history = %s", history)
	}
	seen := map[string]float64{}
	for _, move := range view.Moves {
		seen[move.Direction] = move.Quantity
	}
	if seen["in"] != 2 || seen["out"] != 2 {
		t.Fatalf("moves = %+v", seen)
	}
}

func TestNamedUnknownStockInAddsTheUnits(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	at := time.Date(2026, 5, 5, 10, 0, 0, 0, time.UTC)
	seedLooseScan(env, "scan-in", "011110000002", scan.StockIn, 3, nil, scan.Pending, at)

	productID := nameUnknownScan(t, handler, "scan-in", "011110000002", "Oat milk")
	exchangeJSON(t, handler, http.MethodPost, "/api/scans/scan-in/commit", ``, http.StatusOK)

	var onHand int
	if err := env.DB.QueryRow(`
		SELECT COUNT(*) FROM item_instances ii JOIN items i ON i.id = ii.item_id
		WHERE i.product_id = ? AND ii.removed_at IS NULL`, productID).Scan(&onHand); err != nil {
		t.Fatal(err)
	}
	if onHand != 3 {
		t.Fatalf("on hand = %d", onHand)
	}
}

func TestNamingAnUnknownBarcodeNeedsAName(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	at := time.Date(2026, 5, 5, 10, 0, 0, 0, time.UTC)
	seedLooseScan(env, "scan-blank", "011110000003", scan.StockOut, 1, nil, scan.Pending, at)

	body := exchangeJSON(t, handler, http.MethodPost, "/api/products",
		`{"name":"   ","barcode":"011110000003"}`, http.StatusBadRequest)
	if len(body) == 0 {
		t.Fatal("expected an error message")
	}
	if n := mustCount(t, env.DB, `SELECT COUNT(*) FROM barcodes WHERE barcode = '011110000003'`); n != 0 {
		t.Fatalf("barcode rows = %d", n)
	}
	list := exchangeJSON(t, handler, http.MethodGet, "/api/scans?status=pending", "", http.StatusOK)
	var scans []struct {
		ProductID *string `json:"productId"`
	}
	if err := json.Unmarshal(list, &scans); err != nil || len(scans) != 1 || scans[0].ProductID != nil {
		t.Fatalf("scans = %s (%v)", list, err)
	}
}
