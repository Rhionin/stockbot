package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
)

// seedBoughtLine adds a hand-added line for a new product, added after the
// stock-in that seeding the product records.
func seedBoughtLine(t *testing.T, env testEnv, lineID, productID, name, itemID string, qty int) {
	t.Helper()
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", productID, name, itemID)
	addedAt := time.Now().UTC()
	if _, err := env.DB.Exec(
		`INSERT INTO shopping_list_items (id, user_id, item_id, quantity, source, created_at) VALUES (?, 'user-1', ?, ?, 'manual', ?)`,
		lineID, itemID, qty, addedAt); err != nil {
		t.Fatal(err)
	}
}

func boughtLines(t *testing.T, handler http.Handler) []api.ShoppingListBoughtLine {
	t.Helper()
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/bought", ``, http.StatusOK)
	var resp api.ShoppingListBoughtResponse
	if err := json.Unmarshal(body, &resp); err != nil {
		t.Fatalf("bought: %v body %s", err, body)
	}
	return resp.Items
}

func boughtIDs(lines []api.ShoppingListBoughtLine) []string {
	ids := make([]string, 0, len(lines))
	for _, l := range lines {
		ids = append(ids, l.ID)
	}
	return ids
}

func TestBoughtLineMovesBackToTheList(t *testing.T) {
	handler, env := setupTestWithDB(t)
	seedBoughtLine(t, env, "sli-milk", "prod-milk", "Milk", "item-milk", 3)

	if got := boughtLines(t, handler); len(got) != 0 {
		t.Fatalf("nothing is bought yet, got %+v", got)
	}
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-milk", `{"purchased":true}`, http.StatusOK)
	if shopLineByItem(shoppingLines(t, handler), "item-milk") != nil {
		t.Fatal("a bought line should leave the list")
	}
	got := boughtLines(t, handler)
	if len(got) != 1 || got[0].ID != "sli-milk" || got[0].Name != "Milk" || got[0].Quantity != 3 || got[0].PurchasedAt == "" {
		t.Fatalf("bought list = %+v, want Milk ×3", got)
	}

	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-milk", `{"purchased":false}`, http.StatusOK)
	back := shopLineByItem(shoppingLines(t, handler), "item-milk")
	if back == nil || back.ID != "sli-milk" || back.Quantity != 3 {
		t.Fatalf("moving it back should restore the same line with its amount, got %+v", back)
	}
	if got := boughtLines(t, handler); len(got) != 0 {
		t.Fatalf("a line moved back is no longer bought, got %+v", got)
	}
}

func TestPatchWithoutPurchasedChangesNothing(t *testing.T) {
	handler, env := setupTestWithDB(t)
	seedBoughtLine(t, env, "sli-oats", "prod-oats", "Oats", "item-oats", 1)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-oats", `{"purchased":true}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-oats", `{}`, http.StatusOK)
	if ids := boughtIDs(boughtLines(t, handler)); len(ids) != 1 || ids[0] != "sli-oats" {
		t.Fatalf("an empty update must not move a bought line back, bought = %v", ids)
	}
}

func TestMoveBackUnknownLineIsNotFound(t *testing.T) {
	handler, _ := setupTestWithDB(t)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-missing", `{"purchased":false}`, http.StatusNotFound)
}

func TestBoughtListCoversOnlyThisTrip(t *testing.T) {
	handler, env := setupTestWithDB(t)
	seedBoughtLine(t, env, "sli-old", "prod-old", "Flour", "item-old", 1)
	seedBoughtLine(t, env, "sli-new", "prod-new", "Sugar", "item-new", 1)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-old", `{"purchased":true}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-new", `{"purchased":true}`, http.StatusOK)
	now := time.Now().UTC()
	if _, err := env.DB.Exec(`UPDATE shopping_list_items SET purchased_at = ? WHERE id = 'sli-old'`, now.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := env.DB.Exec(`UPDATE households SET trip_closed_at = ?`, now.Add(-30*time.Minute).Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}

	if ids := boughtIDs(boughtLines(t, handler)); len(ids) != 1 || ids[0] != "sli-new" {
		t.Fatalf("bought this trip = %v, want only sli-new (sli-old was bought before the trip closed)", ids)
	}
}

func TestBoughtLineLeavesOnceStockedIn(t *testing.T) {
	handler, env := setupTestWithDB(t)
	beginUsing(t, env.DB, time.Now().UTC().Add(-30*24*time.Hour))
	seedBoughtLine(t, env, "sli-jam", "prod-jam", "Jam", "item-jam", 1)
	seedBoughtLine(t, env, "sli-tea", "prod-tea", "Tea", "item-tea", 1)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-jam", `{"purchased":true}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPatch, "/api/shopping-list/items/sli-tea", `{"purchased":true}`, http.StatusOK)
	commitScanStockIn(t, handler, env, "scan-jam-in", "prod-jam", time.Now().UTC())

	if ids := boughtIDs(boughtLines(t, handler)); len(ids) != 1 || ids[0] != "sli-tea" {
		t.Fatalf("bought = %v, want only sli-tea (Jam was put away)", ids)
	}
}
