package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

// The Inventory page loads these endpoints together. Each must cost the same
// number of SQL statements for a few items as for many, so a large household
// does not queue hundreds of round trips on the pantry's one or two connections.
func TestInventoryPageEndpointsQueryCountDoesNotGrowWithItems(t *testing.T) {
	db := openCountingDB(t)
	handler, env := setupOnDB(t, db, nil)
	finishOpening(env)

	foods := []string{"Applesauce", "Spaghetti", "Pineapple Chunks", "Granola Clusters", "Cranberry Juice Cocktail",
		"Marinara", "Sauerkraut", "Pistachios", "Blueberry Muffin Mix", "Molasses", "Horseradish", "Sriracha"}
	seeded := 0
	seed := func(pairs int) {
		for ; seeded < pairs; seeded++ {
			food := foods[seeded]
			for b, brand := range []string{"Kirkland", "Great Value"} {
				productID := fmt.Sprintf("prod-load-%d-%d", seeded, b)
				itemID := fmt.Sprintf("item-load-%d-%d", seeded, b)
				seedShelfItem(env, productID, brand+" "+food, itemID)
				for k := 0; k <= b; k++ {
					mustExecTest(t, db, `INSERT INTO item_instances (id, item_id, stock_in_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
						fmt.Sprintf("inst-load-%d-%d-%d", seeded, b, k), itemID)
				}
			}
		}
	}
	paths := []string{"/api/inventory", "/api/products", "/api/group-suggestions"}
	counts := func() map[string]int {
		out := map[string]int{}
		for _, path := range paths {
			exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusOK)
			scanListQueries.reset()
			exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusOK)
			out[path] = len(scanListQueries.snapshot())
		}
		return out
	}

	seed(2)
	few := counts()
	seed(len(foods))
	many := counts()
	for _, path := range paths {
		if many[path] != few[path] {
			t.Errorf("%s ran %d statements for %d items and %d for %d items", path, few[path], 4, many[path], 2*len(foods))
		}
	}

	mustExecTest(t, db, `INSERT INTO household_product_overrides (household_id, product_id, display_name, updated_at)
		SELECT id, 'prod-load-3-1', 'Our Granola', ? FROM households WHERE is_primary = 1`, time.Now().UTC().Format(time.RFC3339))

	var inventory []struct {
		Item struct {
			ID string `json:"id"`
		} `json:"item"`
		InstanceCount int `json:"instanceCount"`
	}
	decodeLoadJSON(t, exchangeJSON(t, handler, http.MethodGet, "/api/inventory", "", http.StatusOK), &inventory)
	if len(inventory) != 2*len(foods) {
		t.Fatalf("inventory listed %d items, want %d", len(inventory), 2*len(foods))
	}
	for _, row := range inventory {
		want := 1
		if row.Item.ID[len(row.Item.ID)-1] == '1' {
			want = 2
		}
		if row.InstanceCount != want {
			t.Errorf("%s shows %d on hand, want %d", row.Item.ID, row.InstanceCount, want)
		}
	}

	var products []struct {
		ID             string `json:"id"`
		Name           string `json:"name"`
		NameOverridden bool   `json:"nameOverridden"`
	}
	decodeLoadJSON(t, exchangeJSON(t, handler, http.MethodGet, "/api/products", "", http.StatusOK), &products)
	if len(products) != 2*len(foods) {
		t.Fatalf("products listed %d, want %d", len(products), 2*len(foods))
	}
	renamed := false
	for _, p := range products {
		if p.ID == "prod-load-3-1" {
			renamed = p.Name == "Our Granola" && p.NameOverridden
		} else if p.NameOverridden {
			t.Errorf("%s shows an override it does not have", p.ID)
		}
	}
	if !renamed {
		t.Errorf("the household's name for prod-load-3-1 is missing: %+v", products)
	}

	var cards []struct {
		Members []struct {
			ProductID string `json:"productId"`
		} `json:"members"`
	}
	decodeLoadJSON(t, exchangeJSON(t, handler, http.MethodGet, "/api/group-suggestions", "", http.StatusOK), &cards)
	if len(cards) != len(foods) {
		t.Fatalf("suggested %d groups, want one per food (%d)", len(cards), len(foods))
	}
	for _, card := range cards {
		if len(card.Members) != 2 {
			t.Errorf("a suggestion lists %d products, want the two brands: %+v", len(card.Members), card.Members)
		}
	}
}

func decodeLoadJSON(t *testing.T, body []byte, into any) {
	t.Helper()
	if err := json.Unmarshal(body, into); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
}
