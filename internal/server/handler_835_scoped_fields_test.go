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
	const (
		moveID   = "move-alder-835-b3"
		itemID   = "item-alder-835-b3"
	)
	seed835HouseholdItemPage(t, fx, fx.Alder, itemID, "group-alder-835-b3", moveID)
	seed835HouseholdItemPage(t, fx, fx.Birch, "item-birch-835-b3", "group-birch-835-b3", "move-birch-835-b3")

	assertForeignMoveNotFound := func(t *testing.T, method, path, payload string) {
		t.Helper()
		beforeMove, moveOK := loadStockMoveRow(t, fx.DB, moveID, fx.Alder.ID)
		if !moveOK {
			t.Fatal("fixture move missing before request")
		}
		beforeOnHand := onHandInstances(t, fx.DB, itemID, fx.Alder.ID)
		status, body := householdRequestStatus(t, fx, fx.Birch, method, path, payload)
		if status == http.StatusForbidden {
			t.Fatalf("%s %s returned 403", method, path)
		}
		if status != http.StatusNotFound {
			t.Fatalf("%s %s status %d body %s", method, path, status, body)
		}
		if !bytes.Equal(body, []byte(moveNotFoundJSON)) {
			t.Fatalf("body = %s want %s", body, moveNotFoundJSON)
		}
		for _, forbidden := range []string{`"productId"`, `"itemId"`, `"shelved"`, `"moves"`, `"onHand"`, moveID, fx.Alder.ProductID, itemID} {
			if bytes.Contains(body, []byte(forbidden)) {
				t.Fatalf("body leaks %q: %s", forbidden, body)
			}
		}
		assertNoLeak(t, body, fx.Alder)
		afterMove, afterOK := loadStockMoveRow(t, fx.DB, moveID, fx.Alder.ID)
		if !afterOK {
			t.Fatal("foreign request removed or hid the move row")
		}
		if afterMove != beforeMove {
			t.Fatalf("move row changed:\nbefore %+v\nafter  %+v", beforeMove, afterMove)
		}
		afterOnHand := onHandInstances(t, fx.DB, itemID, fx.Alder.ID)
		if afterOnHand != beforeOnHand {
			t.Fatalf("on-hand instances %d -> %d", beforeOnHand, afterOnHand)
		}
	}

	t.Run("PATCH", func(t *testing.T) {
		assertForeignMoveNotFound(t, http.MethodPatch, "/api/moves/"+moveID, `{"quantity":99}`)
	})
	t.Run("DELETE", func(t *testing.T) {
		assertForeignMoveNotFound(t, http.MethodDelete, "/api/moves/"+moveID, "")
	})
	t.Run("DELETE missing", func(t *testing.T) {
		status, body := householdRequestStatus(t, fx, fx.Birch, http.MethodDelete, "/api/moves/missing-move-835-b3", "")
		if status != http.StatusNotFound {
			t.Fatalf("status %d body %s", status, body)
		}
		if !bytes.Equal(body, []byte(moveNotFoundJSON)) {
			t.Fatalf("body = %s", body)
		}
	})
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
	status, body := householdRequestStatus(t, fx, h, method, path, payload)
	if status != want {
		t.Fatalf("%s %s as %s: status %d want %d body %s", method, path, h.Name, status, want, body)
	}
	return body
}

func householdRequestStatus(t *testing.T, fx *twoHouseholds, h fixtureHousehold, method, path, payload string) (int, []byte) {
	t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewReader([]byte(payload)))
	if payload != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	stampHousehold(t, req, h)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

type stockMoveRow struct {
	ID           string
	ItemID       string
	ProductID    string
	Direction    string
	Quantity     int
	At           string
	Source       string
	ScanEntryID  string
	Tracked      int
	Unshelved    int
	HouseholdID  string
	CreatedAt    string
}

func loadStockMoveRow(t *testing.T, db *sql.DB, moveID, householdID string) (stockMoveRow, bool) {
	t.Helper()
	var row stockMoveRow
	var at, created time.Time
	var scanEntry sql.NullString
	err := db.QueryRow(`
		SELECT id, item_id, product_id, direction, quantity, at, source, scan_entry_id,
			tracked, unshelved, household_id, created_at
		FROM stock_moves WHERE id = ? AND household_id = ?`, moveID, householdID).Scan(
		&row.ID, &row.ItemID, &row.ProductID, &row.Direction, &row.Quantity, &at, &row.Source,
		&scanEntry, &row.Tracked, &row.Unshelved, &row.HouseholdID, &created,
	)
	if err == sql.ErrNoRows {
		return stockMoveRow{}, false
	}
	if err != nil {
		t.Fatal(err)
	}
	row.At = at.UTC().Format(time.RFC3339)
	row.CreatedAt = created.UTC().Format(time.RFC3339)
	if scanEntry.Valid {
		row.ScanEntryID = scanEntry.String
	}
	return row, true
}

func onHandInstances(t *testing.T, db *sql.DB, itemID, householdID string) int {
	t.Helper()
	var n int
	err := db.QueryRow(`
		SELECT COUNT(*) FROM item_instances ii
		JOIN items i ON i.id = ii.item_id AND i.household_id = ii.household_id
		WHERE ii.item_id = ? AND i.household_id = ? AND ii.removed_at IS NULL`,
		itemID, householdID).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	return n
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