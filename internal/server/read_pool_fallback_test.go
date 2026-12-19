package server

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

func TestHistoryRepairsOnTheWriterWhenTheReaderCannot(t *testing.T) {
	handler, _, writer, _ := tracedPantry(t, 2)
	scope := primaryScope(t, writer)
	ctx := context.Background()
	if err := product.NewCatalog(writer).CreateProduct(ctx, product.Product{ID: "oats", Name: "Rolled Oats"}); err != nil {
		t.Fatal(err)
	}
	mustExecTest(t, writer, `INSERT INTO items (id, household_id, user_id, product_id) VALUES ('item-oats', ?, ?, 'oats')`,
		scope.HouseholdID(), scope.HouseholdID())
	mustExecTest(t, writer, `INSERT INTO item_instances (id, household_id, item_id, stock_in_at) VALUES ('inst-oats', ?, 'item-oats', ?)`,
		scope.HouseholdID(), time.Now().UTC().Add(-time.Hour).Format(time.RFC3339))

	body := exchangeJSON(t, handler, http.MethodGet, "/api/history", "", http.StatusOK)
	var ledger struct {
		Moves []struct {
			Direction string `json:"direction"`
			ProductID string `json:"productId"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(body, &ledger); err != nil {
		t.Fatal(err)
	}
	if len(ledger.Moves) != 1 || ledger.Moves[0].Direction != "in" || ledger.Moves[0].ProductID != "oats" {
		t.Fatalf("moves = %s", body)
	}
	var linked int
	if err := writer.QueryRow(`SELECT COUNT(*) FROM item_instances WHERE id = 'inst-oats' AND stock_move_id IS NOT NULL`).Scan(&linked); err != nil {
		t.Fatal(err)
	}
	if linked != 1 {
		t.Fatal("the writer did not repair the old stock-in")
	}
}

func TestGroupSuggestionsSeedOnTheWriterWhenTheReaderCannot(t *testing.T) {
	handler, _, writer, _ := tracedPantry(t, 2)
	scope := primaryScope(t, writer)
	catalog := product.NewCatalog(writer)
	for id, name := range map[string]string{
		"gv": "Great Value Cut Green Beans",
		"kr": "Kroger Cut Green Beans",
		"dm": "Del Monte Cut Green Beans",
	} {
		if err := catalog.CreateProduct(context.Background(), product.Product{ID: id, Name: name}); err != nil {
			t.Fatal(err)
		}
		mustExecTest(t, writer, `INSERT INTO items (id, household_id, user_id, product_id) VALUES (?, ?, ?, ?)`,
			"item-"+id, scope.HouseholdID(), scope.HouseholdID(), id)
	}

	body := exchangeJSON(t, handler, http.MethodGet, "/api/group-suggestions", "", http.StatusOK)
	var cards []struct {
		Title string `json:"title"`
		Kind  string `json:"kind"`
	}
	if err := json.Unmarshal(body, &cards); err != nil {
		t.Fatal(err)
	}
	if len(cards) != 1 || cards[0].Title != "Cut green beans" || cards[0].Kind != "looks_alike" {
		t.Fatalf("cards = %s", body)
	}
}
