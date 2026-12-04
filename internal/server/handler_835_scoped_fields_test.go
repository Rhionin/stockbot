package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

const (
	itemHistoryNotFoundJSON = `{"error":"That product was not found.","code":"not_found"}`
	moveNotFoundJSON        = `{"error":"That move is no longer in the history.","code":"not_found"}`
)

// B1: household A owns item X with moves; a B member must not read it.
func Test835ForeignItemHistoryReturnsNotFound(t *testing.T) {
	fx := newTwoHouseholds(t)
	const alderItemID = "item-alder-835-b1"
	seed835HouseholdItemPage(t, fx, fx.Alder, alderItemID, "group-alder-835-b1", "move-alder-835-b1")
	seed835HouseholdItemPage(t, fx, fx.Birch, "item-birch-835-b1", "group-birch-835-b1", "move-birch-835-b1")

	path := "/api/items/" + alderItemID + "/history"
	body := householdRequest(t, fx, fx.Birch, http.MethodGet, path, "", http.StatusNotFound)
	if !bytes.Equal(body, []byte(itemHistoryNotFoundJSON)) {
		t.Fatalf("body = %s", body)
	}
	for _, forbidden := range []string{`"name"`, `"productId"`, `"onHand"`, `"moves"`, alderItemID, fx.Alder.ProductID, fx.Alder.Marker} {
		if bytes.Contains(body, []byte(forbidden)) {
			t.Fatalf("body leaks A field %q: %s", forbidden, body)
		}
	}
	assertNoLeak(t, body, fx.Alder)
}

// B2: shared catalog product; group member itemId is scoped to the caller's household.
func TestGroupMembersItemIdScopedToHousehold(t *testing.T) {
	t.Run("returns B item id not A", func(t *testing.T) {
		fx, sharedProduct, alderItemID, birchItemID := seedSharedProductTwoHouseholds(t)
		const groupID = "group-birch-scoped-835"
		seedBirchGroupMember(t, fx, groupID, sharedProduct, "Birch scoped group", "birch scoped group")
		body := householdRequest(t, fx, fx.Birch, http.MethodGet, "/api/groups/"+groupID, "", http.StatusOK)
		var group struct {
			Members []struct {
				ItemID *string `json:"itemId"`
			} `json:"members"`
		}
		if err := json.Unmarshal(body, &group); err != nil {
			t.Fatal(err)
		}
		if len(group.Members) != 1 || group.Members[0].ItemID == nil || *group.Members[0].ItemID != birchItemID {
			t.Fatalf("members = %+v want %s", group.Members, birchItemID)
		}
		if bytes.Contains(body, []byte(alderItemID)) {
			t.Fatalf("response contains IA: %s", body)
		}
	})

	t.Run("null when B has no item row", func(t *testing.T) {
		fx, sharedProduct, alderItemID := seedSharedProductAlderItemOnly(t)
		const groupID = "group-birch-null-835"
		seedBirchGroupMember(t, fx, groupID, sharedProduct, "Birch null member", "birch null member")
		body := householdRequest(t, fx, fx.Birch, http.MethodGet, "/api/groups/"+groupID, "", http.StatusOK)
		var group struct {
			Members []struct {
				ItemID *string `json:"itemId"`
			} `json:"members"`
		}
		if err := json.Unmarshal(body, &group); err != nil {
			t.Fatal(err)
		}
		if len(group.Members) != 1 || group.Members[0].ItemID != nil {
			t.Fatalf("members = %+v, want null itemId", group.Members)
		}
		if bytes.Contains(body, []byte(alderItemID)) {
			t.Fatalf("null case leaked IA: %s", body)
		}
	})
}

func seedSharedProductTwoHouseholds(t *testing.T) (*twoHouseholds, string, string, string) {
	t.Helper()
	fx := newTwoHouseholds(t)
	const sharedProduct = "prod-835-shared-catalog"
	catalog := product.NewCatalog(fx.DB)
	if err := catalog.CreateProduct(context.Background(), product.Product{
		ID: sharedProduct, Name: "Shared pantry staple", Category: "Pantry", UnitOfMeasure: "unit",
	}); err != nil {
		t.Fatal(err)
	}
	const alderItemID = "item-835-alder-ia"
	const birchItemID = "item-835-birch-ib"
	if _, err := fx.DB.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`,
		alderItemID, fx.Alder.ID, sharedProduct, fx.Alder.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.DB.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`,
		birchItemID, fx.Birch.ID, sharedProduct, fx.Birch.ID); err != nil {
		t.Fatal(err)
	}
	return fx, sharedProduct, alderItemID, birchItemID
}

func seedSharedProductAlderItemOnly(t *testing.T) (*twoHouseholds, string, string) {
	t.Helper()
	fx := newTwoHouseholds(t)
	const sharedProduct = "prod-835-shared-catalog-null"
	catalog := product.NewCatalog(fx.DB)
	if err := catalog.CreateProduct(context.Background(), product.Product{
		ID: sharedProduct, Name: "Shared no birch item", Category: "Pantry", UnitOfMeasure: "unit",
	}); err != nil {
		t.Fatal(err)
	}
	const alderItemID = "item-835-alder-ia-null"
	if _, err := fx.DB.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`,
		alderItemID, fx.Alder.ID, sharedProduct, fx.Alder.ID); err != nil {
		t.Fatal(err)
	}
	return fx, sharedProduct, alderItemID
}

// B3: same-household PATCH/DELETE return additive fields; foreign moves are hidden 404 with no write.
func Test835MoveCorrectionAdditiveFields(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "PATCH and DELETE return productId shelved and move itemId",
		setup: func(env testEnv) {
			finishOpening(env)
			seedShelfItem(env, "prod-835-patch", "Patch beans", "item-835-patch")
			at := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
			insertStockMove(env, "move-835-patch", "item-835-patch", "prod-835-patch", "in", 2, at, "manual")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/items/item-835-patch/history",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			h := handlerFromEnv(env)
			moveID := historyMoveID(env, "in")
			patchBody := exchangeJSON(env.T, h, http.MethodPatch, "/api/moves/"+moveID, `{"quantity":2}`, http.StatusOK)
			assertHistoryViewAdditiveFields(env.T, patchBody, "item-835-patch", "prod-835-patch", false)
			deleteBody := exchangeJSON(env.T, h, http.MethodDelete, "/api/moves/"+moveID, "", http.StatusOK)
			assertHistoryViewAdditiveFields(env.T, deleteBody, "item-835-patch", "prod-835-patch", false)
		},
	}})
}

func Test835ForeignMoveCorrectionReturnsNotFound(t *testing.T) {
	fx := newTwoHouseholds(t)
	const moveID = "move-alder-835-b3"
	seed835HouseholdItemPage(t, fx, fx.Alder, "item-alder-835-b3", "group-alder-835-b3", moveID)
	seed835HouseholdItemPage(t, fx, fx.Birch, "item-birch-835-b3", "group-birch-835-b3", "move-birch-835-b3")

	before := moveQuantity(t, fx.DB, moveID, fx.Alder.ID)
	for _, tc := range []struct {
		method  string
		payload string
	}{
		{http.MethodPatch, `{"quantity":99}`},
		{http.MethodDelete, ""},
	} {
		t.Run(tc.method, func(t *testing.T) {
			body := householdRequest(t, fx, fx.Birch, tc.method, "/api/moves/"+moveID, tc.payload, http.StatusNotFound)
			if !bytes.Equal(body, []byte(moveNotFoundJSON)) {
				t.Fatalf("body = %s want %s", body, moveNotFoundJSON)
			}
			for _, forbidden := range []string{`"productId"`, `"itemId"`, `"shelved"`, `"moves"`, `"onHand"`, moveID, fx.Alder.ProductID, "item-alder-835-b3"} {
				if bytes.Contains(body, []byte(forbidden)) {
					t.Fatalf("body leaks %q: %s", forbidden, body)
				}
			}
			assertNoLeak(t, body, fx.Alder)
			after := moveQuantity(t, fx.DB, moveID, fx.Alder.ID)
			if after != before {
				t.Fatalf("move quantity changed %d -> %d", before, after)
			}
		})
	}
}

func seedBirchGroupMember(t *testing.T, fx *twoHouseholds, groupID, productID, name, nameKey string) {
	t.Helper()
	if _, err := fx.DB.Exec(`
		INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed)
		VALUES (?, ?, ?, ?, lower(?), 'same_as_ran_out', 1)`,
		groupID, fx.Birch.ID, fx.Birch.ID, name, nameKey); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.DB.Exec(`
		INSERT INTO product_group_members (product_id, group_id, household_id) VALUES (?, ?, ?)`,
		productID, groupID, fx.Birch.ID); err != nil {
		t.Fatal(err)
	}
}

func householdRequest(t *testing.T, fx *twoHouseholds, h fixtureHousehold, method, path, payload string, want int) []byte {
	t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewReader([]byte(payload)))
	if payload != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	stampHousehold(t, req, h)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	if rec.Code != want {
		t.Fatalf("%s %s as %s: status %d want %d body %s", method, path, h.Name, rec.Code, want, rec.Body.Bytes())
	}
	return rec.Body.Bytes()
}

func moveQuantity(t *testing.T, db *sql.DB, moveID, householdID string) int {
	t.Helper()
	var qty int
	if err := db.QueryRow(`SELECT quantity FROM stock_moves WHERE id = ? AND household_id = ?`, moveID, householdID).Scan(&qty); err != nil {
		t.Fatal(err)
	}
	return qty
}

func assertHistoryViewAdditiveFields(t *testing.T, body []byte, itemID, productID string, shelved bool) {
	t.Helper()
	var view struct {
		ProductID string `json:"productId"`
		Shelved   bool   `json:"shelved"`
		Moves     []struct {
			ItemID string `json:"itemId"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(body, &view); err != nil {
		t.Fatalf("history view: %v (%s)", err, body)
	}
	if view.ProductID != productID {
		t.Fatalf("productId = %q", view.ProductID)
	}
	if view.Shelved != shelved {
		t.Fatalf("shelved = %v want %v", view.Shelved, shelved)
	}
	if len(view.Moves) > 0 && view.Moves[0].ItemID != itemID {
		t.Fatalf("move itemId = %q", view.Moves[0].ItemID)
	}
}