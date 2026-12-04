package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

func Test835ItemHistoryViewFields(t *testing.T) {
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

func Test835GroupMemberItemId(t *testing.T) {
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

func Test835GroupHistoryMoveItemId(t *testing.T) {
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

func Test835LedgerMoveItemId(t *testing.T) {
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

func Test835CrossHouseholdItemPageFields(t *testing.T) {
	fx := newTwoHouseholds(t)
	seed835HouseholdItemPage(t, fx, fx.Alder, "item-alder-835", "group-alder-835", "move-alder-835")
	seed835HouseholdItemPage(t, fx, fx.Birch, "item-birch-835", "group-birch-835", "move-birch-835")

	alderHistory := getJSONForHousehold(t, fx, fx.Alder, "/api/items/item-alder-835/history")
	var alderView struct {
		ProductID string `json:"productId"`
		Moves     []struct {
			ItemID    string `json:"itemId"`
			ProductID string `json:"productId"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(alderHistory, &alderView); err != nil {
		t.Fatal(err)
	}
	if alderView.ProductID != fx.Alder.ProductID {
		t.Fatalf("alder productId = %q", alderView.ProductID)
	}
	for _, move := range alderView.Moves {
		if move.ItemID == "item-birch-835" || move.ProductID == fx.Birch.ProductID {
			t.Fatalf("alder item history leaked birch ids: %+v", move)
		}
	}
	assertNoLeak(t, alderHistory, fx.Birch)

	birchLedger := getJSONForHousehold(t, fx, fx.Birch, "/api/history")
	var birchBody struct {
		Moves []struct {
			ItemID    string `json:"itemId"`
			ProductID string `json:"productId"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(birchLedger, &birchBody); err != nil {
		t.Fatal(err)
	}
	if len(birchBody.Moves) != 1 || birchBody.Moves[0].ItemID != "item-birch-835" {
		t.Fatalf("birch ledger = %+v", birchBody.Moves)
	}
	assertNoLeak(t, birchLedger, fx.Alder)

	alderGroup := getJSONForHousehold(t, fx, fx.Alder, "/api/groups/group-alder-835")
	var groupBody struct {
		Members []struct {
			ProductID string  `json:"productId"`
			ItemID    *string `json:"itemId"`
		} `json:"members"`
	}
	if err := json.Unmarshal(alderGroup, &groupBody); err != nil {
		t.Fatal(err)
	}
	if len(groupBody.Members) != 1 || groupBody.Members[0].ItemID == nil || *groupBody.Members[0].ItemID != "item-alder-835" {
		t.Fatalf("alder group members = %+v", groupBody.Members)
	}
	assertNoLeak(t, alderGroup, fx.Birch)
}

// Test835ForeignHouseholdAdditiveFieldsReturnNotFound proves household A cannot
// read household B's item, group, or history resources that carry #835 fields,
// and that the ledger never exposes B's itemId or productId to A.
func Test835ForeignHouseholdAdditiveFieldsReturnNotFound(t *testing.T) {
	fx := newTwoHouseholds(t)
	const (
		birchItemID  = "item-birch-835"
		birchGroupID = "group-birch-835"
		birchMoveID  = "move-birch-835"
	)
	seed835HouseholdItemPage(t, fx, fx.Alder, "item-alder-835", "group-alder-835", "move-alder-835")
	seed835HouseholdItemPage(t, fx, fx.Birch, birchItemID, birchGroupID, birchMoveID)
	if _, err := fx.DB.Exec(`UPDATE items SET shelved = 1 WHERE id = ? AND household_id = ?`, birchItemID, fx.Birch.ID); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{
		"/api/items/" + birchItemID + "/history",
		"/api/groups/" + birchGroupID,
		"/api/groups/" + birchGroupID + "/history",
	} {
		t.Run(path, func(t *testing.T) {
			body := householdGET(t, fx, fx.Alder, path, http.StatusNotFound)
			assert835NotFoundEnvelope(t, body)
			assertNo835ForeignFieldLeak(t, body, fx.Birch, birchItemID, birchGroupID, birchMoveID)
		})
	}

	ledger := householdGET(t, fx, fx.Alder, "/api/history", http.StatusOK)
	var ledgerBody struct {
		Moves []struct {
			ItemID    string `json:"itemId"`
			ProductID string `json:"productId"`
		} `json:"moves"`
	}
	if err := json.Unmarshal(ledger, &ledgerBody); err != nil {
		t.Fatal(err)
	}
	for _, move := range ledgerBody.Moves {
		if move.ItemID == birchItemID || move.ProductID == fx.Birch.ProductID || move.ItemID == "item-alder-835" && move.ProductID == fx.Birch.ProductID {
			t.Fatalf("alder ledger leaked birch additive fields: %+v", move)
		}
	}
	if bytes.Contains(ledger, []byte(birchItemID)) || bytes.Contains(ledger, []byte(fx.Birch.ProductID)) {
		t.Fatalf("alder ledger body contains birch ids: %s", ledger)
	}
	assertNoLeak(t, ledger, fx.Birch)
}

func seed835HouseholdItemPage(t *testing.T, fx *twoHouseholds, h fixtureHousehold, itemID, groupID, moveID string) {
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

func getJSONForHousehold(t *testing.T, fx *twoHouseholds, h fixtureHousehold, path string) []byte {
	t.Helper()
	return householdGET(t, fx, h, path, http.StatusOK)
}

func householdGET(t *testing.T, fx *twoHouseholds, h fixtureHousehold, path string, want int) []byte {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	stampHousehold(t, req, h)
	rec := httptest.NewRecorder()
	fx.Handler.ServeHTTP(rec, req)
	if rec.Code != want {
		t.Fatalf("%s as %s: status %d want %d body %s", path, h.Name, rec.Code, want, rec.Body.Bytes())
	}
	return rec.Body.Bytes()
}

func assert835NotFoundEnvelope(t *testing.T, body []byte) {
	t.Helper()
	var errBody struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(body, &errBody); err != nil {
		t.Fatalf("not_found body: %v (%s)", err, body)
	}
	if errBody.Code != "not_found" {
		t.Fatalf("code = %q body %s", errBody.Code, body)
	}
}

func assertNo835ForeignFieldLeak(t *testing.T, body []byte, other fixtureHousehold, itemID, groupID, moveID string) {
	t.Helper()
	assertNoLeak(t, body, other)
	for _, forbidden := range []string{itemID, groupID, moveID, other.ProductID, `"itemId"`, `"productId"`, `"shelved"`} {
		if strings.Contains(string(body), forbidden) {
			t.Fatalf("response leaks foreign additive field data %q: %s", forbidden, body)
		}
	}
}