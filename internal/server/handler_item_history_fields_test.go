package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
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
func TestForeignItemHistoryReturnsNotFound(t *testing.T) {
	fx := newTwoHouseholds(t)
	const alderItemID = "item-alder-835-b1"
	seedHouseholdItemPage(t, fx, fx.Alder, alderItemID, "group-alder-835-b1", "move-alder-835-b1")
	seedHouseholdItemPage(t, fx, fx.Birch, "item-birch-835-b1", "group-birch-835-b1", "move-birch-835-b1")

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
func TestMoveCorrectionAdditiveFields(t *testing.T) {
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

func TestForeignMoveCorrectionReturnsNotFound(t *testing.T) {
	fx := newTwoHouseholds(t)
	const (
		moveID = "move-alder-835-b3"
		itemID = "item-alder-835-b3"
	)
	seedHouseholdItemPage(t, fx, fx.Alder, itemID, "group-alder-835-b3", moveID)
	seedHouseholdItemPage(t, fx, fx.Birch, "item-birch-835-b3", "group-birch-835-b3", "move-birch-835-b3")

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
	ID          string
	ItemID      string
	ProductID   string
	Direction   string
	Quantity    int
	At          string
	Source      string
	ScanEntryID string
	Tracked     int
	Unshelved   int
	HouseholdID string
	CreatedAt   string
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

func TestItemHistoryViewFields(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "item history exposes productId shelved and move itemId",
		setup: func(env testEnv) {
			finishOpening(env)
			seedShelfItem(env, "prod-835-active", "Active beans", "item-835-active")
			seedShelfItem(env, "prod-835-wiped", "Wiped oats", "item-835-wiped")
			if _, err := env.DB.Exec(`UPDATE items SET shelved = 1 WHERE id = 'item-835-wiped'`); err != nil {
				env.T.Fatal(err)
			}
			at := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)
			insertStockMove(env, "move-835-active", "item-835-active", "prod-835-active", "in", 2, at, "manual")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/items/item-835-active/history",
			expectedStatus: http.StatusOK,
			assertions: []assertion{
				{path: "$.kind", value: "product"},
				{path: "$.id", value: "item-835-active"},
				{path: "$.productId", value: "prod-835-active"},
				{path: "$.shelved", value: false},
				{path: "$.moves[0].itemId", value: "item-835-active"},
				{path: "$.moves[0].productId", value: "prod-835-active"},
			},
		},
		afterRequest: exchanges(httpExchange{
			method:         http.MethodGet,
			path:           "/api/items/item-835-wiped/history",
			expectedStatus: http.StatusOK,
			assertions: []assertion{
				{path: "$.productId", value: "prod-835-wiped"},
				{path: "$.shelved", value: true},
				{path: "$.moves", value: []any{}},
			},
		}),
	}})
}

func TestGroupMemberItemId(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "group members expose itemId including shelved and null without item row",
		setup: func(env testEnv) {
			finishOpening(env)
			seedShelfItem(env, "prod-835-on-shelf", "On shelf", "item-835-on-shelf")
			seedShelfItem(env, "prod-835-shelved", "Shelved line", "item-835-shelved")
			if _, err := env.DB.Exec(`UPDATE items SET shelved = 1 WHERE id = 'item-835-shelved'`); err != nil {
				env.T.Fatal(err)
			}
			if err := env.ProductStore.CreateProduct(context.Background(), product.Product{
				ID: "prod-835-no-item", Name: "Catalog only", Category: "Pantry", UnitOfMeasure: "unit",
			}); err != nil {
				env.T.Fatal(err)
			}
			mustExec(env, `INSERT INTO product_groups (id, user_id, name, name_key, rule, rule_confirmed)
				VALUES ('group-835-members', 'user-1', 'Pick three', 'pick three', 'same_as_ran_out', 1)`)
			for _, pid := range []string{"prod-835-on-shelf", "prod-835-shelved", "prod-835-no-item"} {
				mustExec(env, `INSERT INTO product_group_members (product_id, group_id) VALUES (?, 'group-835-members')`, pid)
			}
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/groups/group-835-members",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			var group struct {
				Members []struct {
					ProductID string  `json:"productId"`
					ItemID    *string `json:"itemId"`
				} `json:"members"`
			}
			body, _ := io.ReadAll(env.Res.Body)
			if err := json.Unmarshal(body, &group); err != nil {
				env.T.Fatal(err)
			}
			itemIDs := map[string]*string{}
			for _, m := range group.Members {
				itemIDs[m.ProductID] = m.ItemID
			}
			if itemIDs["prod-835-on-shelf"] == nil || *itemIDs["prod-835-on-shelf"] != "item-835-on-shelf" {
				env.T.Fatalf("on-shelf member itemId = %v", itemIDs["prod-835-on-shelf"])
			}
			if itemIDs["prod-835-shelved"] == nil || *itemIDs["prod-835-shelved"] != "item-835-shelved" {
				env.T.Fatalf("shelved member itemId = %v", itemIDs["prod-835-shelved"])
			}
			if v, ok := itemIDs["prod-835-no-item"]; !ok || v != nil {
				env.T.Fatalf("no-item row itemId = %v, want null", v)
			}
		},
	}})
}

func TestGroupHistoryMoveItemId(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "group history moves include itemId",
		setup: func(env testEnv) {
			finishOpening(env)
			seedShelfItem(env, "prod-835-a", "Bean A", "item-835-a")
			seedShelfItem(env, "prod-835-b", "Bean B", "item-835-b")
			mustExec(env, `INSERT INTO product_groups (id, user_id, name, name_key, rule, rule_confirmed)
				VALUES ('group-835-history', 'user-1', 'Pair', 'pair', 'same_as_ran_out', 1)`)
			mustExec(env, `INSERT INTO product_group_members (product_id, group_id) VALUES ('prod-835-a', 'group-835-history'), ('prod-835-b', 'group-835-history')`)
			at := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
			insertStockMove(env, "move-835-a", "item-835-a", "prod-835-a", "in", 1, at, "scan")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/groups/group-835-history/history",
			expectedStatus: http.StatusOK,
			assertions: []assertion{
				{path: "$.kind", value: "group"},
				{path: "$.productId", absent: true},
				{path: "$.shelved", absent: true},
				{path: "$.moves[0].itemId", value: "item-835-a"},
				{path: "$.moves[0].productId", value: "prod-835-a"},
			},
		},
	}})
}

func TestLedgerMoveItemId(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "household ledger moves include itemId",
		setup: func(env testEnv) {
			finishOpening(env)
			seedShelfItem(env, "prod-835-ledger", "Ledger milk", "item-835-ledger")
			at := time.Date(2026, 11, 3, 10, 0, 0, 0, time.UTC)
			insertStockMove(env, "move-835-ledger", "item-835-ledger", "prod-835-ledger", "out", 1, at, "manual")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/history",
			expectedStatus: http.StatusOK,
			assertions: []assertion{
				{path: "$.moves[0].itemId", value: "item-835-ledger"},
				{path: "$.moves[0].productId", value: "prod-835-ledger"},
			},
		},
	}})
}

func seedHouseholdItemPage(t *testing.T, fx *twoHouseholds, h fixtureHousehold, itemID, groupID, moveID string) {
	t.Helper()
	if _, err := fx.DB.Exec(`
		INSERT INTO items (id, user_id, product_id, household_id)
		VALUES (?, ?, ?, ?)`, itemID, h.ID, h.ProductID, h.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.DB.Exec(`
		INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed)
		VALUES (?, ?, ?, ?, lower(?), 'same_as_ran_out', 1)`,
		groupID, h.ID, h.ID, h.Marker+" group", h.Marker+" group"); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.DB.Exec(`
		INSERT INTO product_group_members (product_id, group_id, household_id)
		VALUES (?, ?, ?)`, h.ProductID, groupID, h.ID); err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 11, 4, 8, 0, 0, 0, time.UTC)
	if _, err := fx.DB.Exec(`
		INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id)
		VALUES (?, ?, ?, 'in', 1, ?, 'manual', ?)`,
		moveID, itemID, h.ProductID, at, h.ID); err != nil {
		t.Fatal(err)
	}
}
