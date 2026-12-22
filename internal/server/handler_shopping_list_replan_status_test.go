package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/carttest"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
)

// --- T4 touched line (HTTP) ---

// TestReplanPlanBasisKinds — planBasis.target.kind on GET for amount target.
func TestReplanPlanBasisKinds(t *testing.T) {
	handler, env := setupTestWithDB(t)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t10", "T10", "item-571-t10")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-t10", `{"kind":"amount","value":3}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, row := range rows {
		if row["itemId"] != "item-571-t10" {
			continue
		}
		pb, ok := row["planBasis"].(map[string]any)
		if !ok {
			t.Fatal("missing planBasis")
		}
		target, ok := pb["target"].(map[string]any)
		if !ok || target["kind"] != "amount" {
			t.Fatalf("target %#v", pb["target"])
		}
		if _, ok := row["basis"]; ok {
			t.Fatal("legacy basis must match master (omitted)")
		}
		found = true
	}
	if !found {
		t.Fatal("item row missing")
	}
}

// TestReplanOffListIdAndReason — offList id is line_key with lastChange.reason.
func TestReplanOffListIdAndReason(t *testing.T) {
	handler, env := setupTestWithDB(t)
	scope := primaryScope(t, env.DB)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-off", "Off List Product", "item-571-off")
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, reason, cause, from_qty, to_qty, at, trip_seq)
		VALUES (?, 'item:item-571-off', 'taken_off', 'on_hand_meets_par', 'put_away', 1, 0, '2026-03-01T00:00:00Z', 0)`, scope.HouseholdID())
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	var doc struct {
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	for _, row := range doc.OffList {
		if row["id"] == "item:item-571-off" {
			if name, _ := row["name"].(string); name != "Off List Product" {
				t.Fatalf("offList name %q", name)
			}
			if row["offListReason"] != "taken_off" {
				t.Fatalf("offListReason %#v", row["offListReason"])
			}
			lc, ok := row["lastChange"].(map[string]any)
			if !ok || lc["reason"] != "on_hand_meets_par" {
				t.Fatalf("offList row %#v", row)
			}
			return
		}
	}
	t.Fatalf("missing offList row for item-571-off")
}

// TestReplanOffListReasonPerKind — per-kind offListReason on status=1 GET.
func TestReplanOffListReasonPerKind(t *testing.T) {
	t.Run("display_name_override", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		hid := scope.HouseholdID()
		const prodID = "prod-571-off-override"
		const rawName = "Catalog Raw Name"
		const overrideName = "Household Override Name"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, rawName, "item-571-off-override")
		if err := env.ProductStore.SaveDisplayName(context.Background(), scope, prodID, overrideName); err != nil {
			t.Fatal(err)
		}
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-off-override", `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND item_id = 'item-571-off-override'`, hid)
		mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, ?, 'item-571-off-override', 2)`, hid, hid)
		assertOffListReasonHTTP(t, handler, shopping.ItemLineKey("item-571-off-override"), "removed", overrideName)
		if overrideName == rawName {
			t.Fatal("test fixture must use distinct catalog vs override names")
		}
	})
	t.Run("removed_group", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		hid := scope.HouseholdID()
		const itemA = "item-571-rem-grp-a"
		const prodA = "prod-571-rem-grp-a"
		const prodB = "prod-571-rem-grp-b"
		groupID := "grp-571-rem"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodA, "GA", itemA)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodB, "GB", "item-571-rem-grp-b")
		mustExecTest(t, env.DB, `INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed) VALUES (?, ?, ?, 'GP', 'gp', 'favorite', 1)`,
			groupID, hid, hid)
		mustExecTest(t, env.DB, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, ?, ?), (?, ?, ?)`,
			hid, groupID, prodA, hid, groupID, prodB)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/groups/"+groupID+"/target", `{"kind":"items","value":3}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND group_id = ?`, hid, groupID)
		var tripSeq int
		if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripSeq); err != nil {
			t.Fatal(err)
		}
		mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, group_id, expires_trip) VALUES (?, ?, ?, ?, ?)`,
			hid, hid, itemA, groupID, tripSeq+1)
		groupKey := shopping.GroupLineKey(groupID)
		assertOffListReasonHTTP(t, handler, groupKey, "removed", "GP")
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
		var doc struct {
			OffList []map[string]any `json:"offList"`
		}
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		for _, row := range doc.OffList {
			if row["id"] != groupKey {
				continue
			}
			gid, _ := row["groupId"].(string)
			if gid != groupID {
				t.Fatalf("groupId got %q want %q", gid, groupID)
			}
			return
		}
		t.Fatalf("offList missing group row %q", groupKey)
	})
	t.Run("removed", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		hid := scope.HouseholdID()
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-rem", "Removed Product", "item-571-rem")
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-rem", `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND item_id = 'item-571-rem'`, hid)
		mustExecTest(t, env.DB, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, ?, 'item-571-rem', 2)`, hid, hid)
		lineKey := shopping.ItemLineKey("item-571-rem")
		assertOffListReasonHTTP(t, handler, lineKey, "removed", "Removed Product")
		assertSummaryCountsHTTP(t, handler, 0, 0, 1)
	})
	t.Run("opening", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-open", "Opening Product", "item-571-open")
		setSupplyQuantity(t, env.DB, "prod-571-open", 3)
		assertOffListReasonHTTP(t, handler, shopping.ItemLineKey("item-571-open"), "opening", "Opening Product")
		assertSummaryCountsHTTP(t, handler, 0, 0, 1)
	})
	t.Run("taken_off", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		scope := primaryScope(t, env.DB)
		hid := scope.HouseholdID()
		const itemID = "item-571-off-kind"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-off-kind", "Off Kind", itemID)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		var tripSeq int
		if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripSeq); err != nil {
			t.Fatal(err)
		}
		lineKey := shopping.ItemLineKey(itemID)
		mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND item_id = ?`, hid, itemID)
		mustExecTest(t, env.DB, `DELETE FROM list_line_changes WHERE household_id = ? AND line_key = ?`, hid, lineKey)
		mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, reason, cause, from_qty, to_qty, at, trip_seq)
			VALUES (?, ?, 'taken_off', 'on_hand_meets_par', 'put_away', 1, 0, '2026-03-01T00:00:00Z', ?)`, hid, lineKey, tripSeq)
		assertOffListReasonHTTP(t, handler, shopping.ItemLineKey(itemID), "taken_off", "Off Kind")
	})
	t.Run("not_on_list", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		registerProductionShapeKroger(env)
		scope := primaryScope(t, env.DB)
		const itemID = "item-571-flag"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-flag", "Flag Product", itemID)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		var tripSeq int
		if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&tripSeq); err != nil {
			t.Fatal(err)
		}
		mustExecTest(t, env.DB, `INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, ?, ?)`,
			scope.HouseholdID(), shopping.ItemLineKey(itemID), tripSeq)
		seedCartLineFailedSend(t, env.DB, scope.HouseholdID(), itemID, "api_error")
		mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND item_id = ?`, scope.HouseholdID(), itemID)
		assertOffListReasonHTTP(t, handler, shopping.ItemLineKey(itemID), "not_on_list", "Flag Product", "kroger")
	})
	t.Run("drops_unnamed", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		registerProductionShapeKroger(env)
		scope := primaryScope(t, env.DB)
		const itemID = "item-571-ghost"
		ghostKey := shopping.ItemLineKey(itemID)
		if _, err := env.DB.Exec(`INSERT INTO products (id, name, category) VALUES ('prod-571-ghost', '', 'c')`); err != nil {
			t.Fatal(err)
		}
		if _, err := env.DB.Exec(`INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, 'prod-571-ghost')`,
			itemID, scope.HouseholdID(), scope.HouseholdID()); err != nil {
			t.Fatal(err)
		}
		beginUsing(t, env.DB, time.Now())
		mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
			VALUES ('line-ghost', ?, ?, ?, 1, 'manual', datetime('now'))`, scope.HouseholdID(), scope.HouseholdID(), itemID)
		var tripSeq int
		if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&tripSeq); err != nil {
			t.Fatal(err)
		}
		mustExecTest(t, env.DB, `INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, ?, ?)`,
			scope.HouseholdID(), ghostKey, tripSeq)
		seedCartLineFailedSend(t, env.DB, scope.HouseholdID(), itemID, "api_error")
		body := exchangeStatusJSON(t, handler, "/api/shopping-list?status=1&provider=kroger")
		var doc struct {
			Items           []map[string]any `json:"items"`
			OffList         []map[string]any `json:"offList"`
			AttentionGroups []map[string]any `json:"attentionGroups"`
		}
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		var ghostRow map[string]any
		for _, row := range doc.Items {
			if row["lineKey"] == ghostKey {
				ghostRow = row
				break
			}
		}
		if ghostRow == nil {
			for _, row := range doc.OffList {
				if row["id"] == ghostKey {
					ghostRow = row
					break
				}
			}
		}
		if ghostRow == nil {
			t.Fatal("unnamed flagged row must be emitted on items or offList")
		}
		if ghostRow["name"] != "" {
			t.Fatalf("name %#v want empty string", ghostRow["name"])
		}
		if ghostRow["needsAttention"] == nil {
			t.Fatal("unnamed flagged row must carry needsAttention")
		}
		sumBody := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/summary", "", http.StatusOK)
		var sum struct {
			NeedsAttention int `json:"needsAttention"`
		}
		if err := json.Unmarshal(sumBody, &sum); err != nil {
			t.Fatal(err)
		}
		if sum.NeedsAttention != 1 {
			t.Fatalf("needsAttention %d want 1", sum.NeedsAttention)
		}
	})
	t.Run("zero_for_trip", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		registerProductionShapeKroger(env)
		const itemID = "item-679-zero"
		const lineID = "line-679-zero"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-679-zero", "Zero Trip", itemID)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		mustExecTest(t, env.DB, `UPDATE shopping_list_items SET id = ? WHERE household_id = ? AND item_id = ?`,
			lineID, primaryScope(t, env.DB).HouseholdID(), itemID)
		exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+lineID+"/adjustment?provider=kroger",
			`{"adjustment":0}`, http.StatusOK)
		const actorID = "user-a5-zft"
		setAt := time.Date(2026, 11, 10, 15, 4, 5, 123456789, time.UTC)
		mustExecTest(t, env.DB, `INSERT INTO users (id, name, email_norm, pw_hash, created_at) VALUES (?, 'A5 Actor', 'a5@test', 'x', datetime('now'))`, actorID)
		mustExecTest(t, env.DB, `UPDATE shopping_list_entry_adjustments SET actor_user_id = ?, set_at = ? WHERE household_id = ? AND entry_id = ?`,
			actorID, setAt.UTC().Format(time.RFC3339Nano), primaryScope(t, env.DB).HouseholdID(), lineID)
		lineKey := shopping.ItemLineKey(itemID)
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
		var doc struct {
			Items           []map[string]any `json:"items"`
			OffList         []map[string]any `json:"offList"`
			AttentionGroups []map[string]any `json:"attentionGroups"`
		}
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		for _, row := range doc.Items {
			if row["lineKey"] == lineKey {
				t.Fatalf("zero line still in items: %#v", row)
			}
		}
		var offRow map[string]any
		for _, row := range doc.OffList {
			if row["id"] == lineKey {
				offRow = row
				break
			}
		}
		if offRow == nil {
			t.Fatalf("missing offList %q", lineKey)
		}
		if offRow["offListReason"] != "zero_for_trip" {
			t.Fatalf("offListReason %#v", offRow["offListReason"])
		}
		zft, _ := offRow["zeroForTrip"].(map[string]any)
		if zft == nil {
			t.Fatal("zeroForTrip missing")
		}
		if zft["entryId"] != lineID || zft["providerId"] != "kroger" {
			t.Fatalf("zeroForTrip ids %#v", zft)
		}
		if zft["actorUserId"] != actorID {
			t.Fatalf("actorUserId %#v want %q (A5 mutant)", zft["actorUserId"], actorID)
		}
		if zft["actorDisplayName"] != "A5 Actor" {
			t.Fatalf("actorDisplayName %#v want A5 Actor", zft["actorDisplayName"])
		}
		wantSetAt := setAt.UTC().Format(time.RFC3339Nano)
		if zft["setAt"] != wantSetAt {
			t.Fatalf("setAt %#v want %q", zft["setAt"], wantSetAt)
		}
		assertOffListReasonHTTP(t, handler, lineKey, "zero_for_trip", "Zero Trip")
		assertSummaryCountsHTTP(t, handler, 0, 0, 1)
		for _, g := range doc.AttentionGroups {
			for _, k := range g["rowKeys"].([]any) {
				if k == lineKey {
					t.Fatalf("zero line in attention group")
				}
			}
		}
		legacy := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?provider=kroger", "", http.StatusOK)
		var rows []map[string]any
		if err := json.Unmarshal(legacy, &rows); err != nil {
			t.Fatal(err)
		}
		var found bool
		for _, row := range rows {
			if row["id"] != lineID {
				continue
			}
			found = true
			if adj, ok := row["adjustment"].(float64); !ok || int(adj) != 0 {
				t.Fatalf("legacy adjustment %#v", row["adjustment"])
			}
		}
		if !found {
			t.Fatal("legacy list missing zero line")
		}
	})
	t.Run("zero_for_trip_group", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		registerProductionShapeKroger(env)
		openOnly := carttest.NewFake(cart.Capabilities{
			Auth: cart.AuthNone, Delivery: cart.DeliveryServerPush,
			Confirmation: cart.ConfirmPerRequest, Mutation: cart.MutateAddOnly,
			Identity: cart.IdentityDerived,
		}, nil)
		if err := env.Registry.Register(openOnly, cart.WithCredentialsConfigured(true)); err != nil {
			t.Fatal(err)
		}
		scope := primaryScope(t, env.DB)
		hid := scope.HouseholdID()
		const itemA = "item-679-zft-grp-a"
		const prodA = "prod-679-zft-grp-a"
		const prodB = "prod-679-zft-grp-b"
		groupID := "grp-679-zft"
		groupKey := shopping.GroupLineKey(groupID)
		const groupLineID = "line-679-zft-grp"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodA, "GA", itemA)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodB, "GB", "item-679-zft-grp-b")
		mustExecTest(t, env.DB, `INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, rule_confirmed) VALUES (?, ?, ?, 'GP', 'gp679', 'favorite', 1)`,
			groupID, hid, hid)
		mustExecTest(t, env.DB, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, ?, ?), (?, ?, ?)`,
			hid, groupID, prodA, hid, groupID, prodB)
		beginUsing(t, env.DB, time.Now())
		exchangeJSON(t, handler, http.MethodPut, "/api/groups/"+groupID+"/target", `{"kind":"items","value":4}`, http.StatusOK)
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
		mustExecTest(t, env.DB, `UPDATE shopping_list_items SET id = ?, group_id = ? WHERE household_id = ? AND purchased_at IS NULL`,
			groupLineID, groupID, hid)
		exchangeJSON(t, handler, http.MethodPut, "/api/shopping-list/items/"+groupLineID+"/adjustment?provider=kroger",
			`{"adjustment":0}`, http.StatusOK)
		assertOffListReasonHTTP(t, handler, groupKey, "zero_for_trip", "GP")
		body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
		var doc struct {
			Items   []map[string]any `json:"items"`
			OffList []map[string]any `json:"offList"`
		}
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		var offRow map[string]any
		for _, row := range doc.OffList {
			if row["id"] == groupKey {
				offRow = row
				break
			}
		}
		if offRow == nil {
			t.Fatalf("missing offList %q", groupKey)
		}
		if offRow["groupId"] != groupID {
			t.Fatalf("groupId %#v", offRow["groupId"])
		}
		zft, _ := offRow["zeroForTrip"].(map[string]any)
		if zft == nil || zft["entryId"] != groupLineID {
			t.Fatalf("zeroForTrip %#v", zft)
		}
		exchangeJSON(t, handler, http.MethodPost, "/api/providers/"+openProvider+"/ledger/reset", ``, http.StatusCreated)
		body = exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		var inItems bool
		for _, row := range doc.Items {
			if row["lineKey"] == groupKey {
				inItems = true
				lc, ok := row["lastChange"].(map[string]any)
				if !ok || lc["effect"] != "added" || lc["cause"] != "new_trip" {
					t.Fatalf("lastChange %#v", lc)
				}
			}
		}
		if !inItems {
			t.Fatal("group not back in items after trip advance")
		}
		for _, row := range doc.OffList {
			if row["id"] == groupKey {
				t.Fatalf("group still in offList: %#v", row)
			}
		}
	})
}

// TestReplanSinceStatusFullEnvelope — since+status=1 returns full envelope on change.
func TestReplanSinceStatusFullEnvelope(t *testing.T) {
	handler, env := setupTestWithDB(t)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t13", "T13", "item-571-t13")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-t13", `{"kind":"amount","value":3}`, http.StatusOK)
	cursor, err := changes.Current(context.Background(), env.DB, primaryScope(t, env.DB).HouseholdID(), changes.ScopeList)
	if err != nil {
		t.Fatal(err)
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	defPath := "/api/shopping-list?since=" + cursor
	defRes := exchangeJSON(t, handler, http.MethodGet, defPath, "", http.StatusOK)
	var defDoc map[string]any
	if err := json.Unmarshal(defRes, &defDoc); err != nil {
		t.Fatal(err)
	}
	if defDoc["changed"] != true {
		t.Fatalf("default since changed %#v", defDoc)
	}
	if _, ok := defDoc["items"]; !ok {
		t.Fatalf("default since response %#v", defDoc)
	}
	path := "/api/shopping-list?since=" + cursor + "&status=1"
	res := exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusOK)
	var doc map[string]any
	if err := json.Unmarshal(res, &doc); err != nil {
		t.Fatal(err)
	}
	if _, bad := doc["changed"]; bad {
		t.Fatalf("status=1 envelope must not include changed %#v", doc)
	}
	for _, k := range []string{"cursor", "listStale", "items", "offList", "stores", "attentionGroups"} {
		if _, ok := doc[k]; !ok {
			t.Fatalf("status=1 missing %q %#v", k, doc)
		}
	}
}

// TestReplanGETWithoutProviderHTTP — list GET/summary do not call provider HTTP.
func TestReplanGETWithoutProviderHTTP(t *testing.T) {
	handler, env := setupTestWithDB(t)
	script := carttest.NewScript().WithAddOutcomes(carttest.AddOutcome{
		Result: cart.ProvisionResult{Disposition: cart.DispositionAccepted, Status: 200},
	})
	provider := carttest.NewFake(cart.Capabilities{
		Auth: cart.AuthOAuth2, Delivery: cart.DeliveryServerPush, Confirmation: cart.ConfirmPerRequest,
		Mutation: cart.MutateAddOnly, Identity: cart.IdentityDerived,
	}, script)
	providerID := string(provider.ID())
	if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	if err := connection.NewDirectory(env.DB).Write(context.Background(), primaryScope(t, env.DB), &connection.Connection{
		Provider: providerID, State: connection.StateConnected, AccessToken: "t",
	}); err != nil {
		t.Fatal(err)
	}
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t14", "T14", "item-571-t14")
	beginUsing(t, env.DB, time.Now())
	recorder, ok := provider.(carttest.Calls)
	if !ok {
		t.Fatal("fake provider must implement Calls")
	}
	before := len(recorder.Calls())
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list", expectedStatus: http.StatusOK})
	executeExchange(t, handler, httpExchange{method: http.MethodGet, path: "/api/shopping-list/summary", expectedStatus: http.StatusOK})
	after := len(recorder.Calls())
	if after != before {
		t.Fatalf("provider Calls %d -> %d on GET list/summary", before, after)
	}
}

// TestReplanStatusQueryBound — SQL count sublinear in N.
func TestReplanStatusQueryBound(t *testing.T) {
	db := openCountingDB(t)
	handler, env := setupOnDB(t, db, nil)
	beginUsing(t, env.DB, time.Now())
	for i := 0; i < 50; i++ {
		pid := fmt.Sprintf("prod-571-p-%02d", i)
		iid := fmt.Sprintf("item-571-p-%02d", i)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", pid, "P", iid)
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+iid, `{"kind":"amount","value":5}`, http.StatusOK)
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	scanListQueries.reset()
	exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	q50 := len(scanListQueries.snapshot())

	dbEmpty := openCountingDB(t)
	handlerEmpty, envEmpty := setupOnDB(t, dbEmpty, nil)
	beginUsing(t, envEmpty.DB, time.Now())
	scanListQueries.reset()
	exchangeJSON(t, handlerEmpty, http.MethodGet, "/api/shopping-list?status=1", "", http.StatusOK)
	q0 := len(scanListQueries.snapshot())
	if q0 > replanQueryBaseline {
		t.Fatalf("Q(0)=%d exceeds documented Q0=%d", q0, replanQueryBaseline)
	}
	delta := q50 - q0
	allowedDelta := replanQueryPerChunk * ((50 + replanQueryChunk - 1) / replanQueryChunk)
	if delta > allowedDelta {
		t.Fatalf("Q(50)-Q(0)=%d exceeds k*ceil(N/50)=%d (Q50=%d Q0=%d k=%d)", delta, allowedDelta, q50, q0, replanQueryPerChunk)
	}
}

// TestReplanSummaryFourLineFixture — summary counts align with a four-line status=1 fixture.
func TestReplanSummaryFourLineFixture(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerProductionShapeKroger(env)
	scope := primaryScope(t, env.DB)
	hid := scope.HouseholdID()
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-b4-clean", "B4 Clean", "item-b4-clean")
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-b4-flag", "B4 Flag", "item-b4-flag")
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-b4-off", "B4 Off", "item-b4-off")
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-b4-ne", "B4 NE", "item-b4-ne")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-b4-clean", `{"kind":"amount","value":3}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-b4-flag", `{"kind":"amount","value":3}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-b4-off", `{"kind":"amount","value":3}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	var tripSeq int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, hid).Scan(&tripSeq); err != nil {
		t.Fatal(err)
	}
	mustExecTest(t, env.DB, `INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES
		(?, 'item:item-b4-flag', ?),
		(?, 'item:item-b4-ne', ?)`,
		hid, tripSeq, hid, tripSeq)
	seedCartLineFailedSend(t, env.DB, hid, "item-b4-flag", "api_error")
	mustExecTest(t, env.DB, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
		VALUES ('line-b4-ne', ?, ?, 'item-b4-ne', 1, 'manual', datetime('now'))`, hid, hid)
	seedCartLineFailedSend(t, env.DB, hid, "item-b4-ne", "api_error")
	mustExecTest(t, env.DB, `DELETE FROM shopping_list_items WHERE household_id = ? AND item_id = 'item-b4-off'`, hid)
	mustExecTest(t, env.DB, `DELETE FROM list_line_changes WHERE household_id = ? AND line_key = 'item:item-b4-off'`, hid)
	mustExecTest(t, env.DB, `INSERT INTO list_line_changes (household_id, line_key, effect, reason, cause, from_qty, to_qty, at, trip_seq)
		VALUES (?, 'item:item-b4-off', 'taken_off', 'on_hand_meets_par', 'put_away', 1, 0, '2026-03-01T00:00:00Z', ?)`,
		hid, tripSeq)
	mustExecTest(t, env.DB, `UPDATE shopping_list_items SET touched = 1 WHERE household_id = ? AND item_id = 'item-b4-flag'`, hid)
	listBody := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
	sumBody := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/summary", "", http.StatusOK)
	var listDoc struct {
		Items   []map[string]any `json:"items"`
		OffList []map[string]any `json:"offList"`
	}
	if err := json.Unmarshal(listBody, &listDoc); err != nil {
		t.Fatal(err)
	}
	shortFromList := countReplanShortNowFromMaps(listDoc.Items)
	offFromList := notOnListCount(listDoc.OffList)
	attnFromList := countReplanAttnFromListDoc(listDoc.Items, listDoc.OffList)
	var sum struct {
		ShortNow       int `json:"shortNow"`
		NeedsAttention int `json:"needsAttention"`
		NotOnList      int `json:"notOnList"`
	}
	if err := json.Unmarshal(sumBody, &sum); err != nil {
		t.Fatal(err)
	}
	if sum.ShortNow != 1 || shortFromList != 1 {
		t.Fatalf("shortNow sum=%d list=%d want 1", sum.ShortNow, shortFromList)
	}
	if sum.NeedsAttention != 2 || attnFromList != 2 {
		t.Fatalf("needsAttention sum=%d list=%d want 2", sum.NeedsAttention, attnFromList)
	}
	if sum.NotOnList != 1 || offFromList != 1 {
		t.Fatalf("notOnList sum=%d list=%d want 1", sum.NotOnList, offFromList)
	}
}

// TestReplanOffListIdMatchesLineKey — offList id equals line_key.
func TestReplanOffListIdMatchesLineKey(t *testing.T) {
	TestReplanOffListIdAndReason(t)
}

// TestReplanExportListStale — busy coalescer → 409 list_stale, no provider call.
func TestReplanExportListStale(t *testing.T) {
	t.Run("stale", func(t *testing.T) {
		db := setupTestDB(t)
		coalescer := shopping.NewListCoalescer(db, db, emptyReplanPlan(db), shopping.NewStore(db))
		coalescer.DrainGate = func() { time.Sleep(3 * time.Second) }
		coalescer.SetDebounce(time.Millisecond)
		handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
		script := carttest.NewScript().WithAddOutcomes(carttest.AddOutcome{
			Result: cart.ProvisionResult{Disposition: cart.DispositionAccepted, Status: 200},
		})
		provider := carttest.NewFake(cart.Capabilities{
			Auth: cart.AuthNone, Delivery: cart.DeliveryServerPush, Confirmation: cart.ConfirmPerRequest,
			Mutation: cart.MutateAddOnly, Identity: cart.IdentityDerived,
		}, script)
		if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
			t.Fatal(err)
		}
		recorder, ok := provider.(carttest.Calls)
		if !ok {
			t.Fatal("fake must implement Calls")
		}
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-t23", "T23", "item-571-t23")
		insertManualShoppingItem(t, env.DB, "line-t23", "user-1", "item-571-t23", 1)
		scope := primaryScope(t, env.DB)
		var sendResultsBefore int
		if err := env.DB.QueryRow(`SELECT COUNT(*) FROM cart_line_results WHERE household_id = ?`, scope.HouseholdID()).Scan(&sendResultsBefore); err != nil {
			t.Fatal(err)
		}
		beforeCalls := len(recorder.Calls())
		_ = coalescer.Enqueue(context.Background(), scope, shopping.CauseListUpdated, nil, shopping.BurstMeta{})
		time.Sleep(5 * time.Millisecond)
		wantBody := fmt.Sprintf(`{"error":%q,"code":"list_stale"}`, shopping.ListStaleSentence)
		body := exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/export",
			`{"provider":"`+string(provider.ID())+`"}`, http.StatusConflict)
		if string(body) != wantBody {
			t.Fatalf("body %s want %s", body, wantBody)
		}
		if len(recorder.Calls()) != beforeCalls {
			t.Fatalf("provider Calls during stale export")
		}
		var sendResultsAfter int
		if err := env.DB.QueryRow(`SELECT COUNT(*) FROM cart_line_results WHERE household_id = ?`, scope.HouseholdID()).Scan(&sendResultsAfter); err != nil {
			t.Fatal(err)
		}
		if sendResultsAfter != sendResultsBefore {
			t.Fatalf("cart_line_results %d -> %d", sendResultsBefore, sendResultsAfter)
		}
	})
	t.Run("success", func(t *testing.T) {
		db := setupTestDB(t)
		coalescer := shopping.NewListCoalescer(db, db, emptyReplanPlan(db), shopping.NewStore(db))
		coalescer.SetDebounce(time.Millisecond)
		handler, env := setupOnDB(t, db, nil, WithListCoalescer(coalescer))
		script := carttest.NewScript().WithAddOutcomes(carttest.AddOutcome{
			Result: cart.ProvisionResult{Disposition: cart.DispositionAccepted, Status: 200},
		})
		provider := carttest.NewFake(cart.Capabilities{
			Auth: cart.AuthNone, Delivery: cart.DeliveryServerPush, Confirmation: cart.ConfirmPerRequest,
			Mutation: cart.MutateAddOnly, Identity: cart.IdentityDerived,
		}, script)
		if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
			t.Fatal(err)
		}
		scope := primaryScope(t, env.DB)
		pid := string(provider.ID())
		mustExecTest(t, env.DB, `INSERT INTO provider_app_credentials (id, user_id, household_id, provider_id, client_id, client_secret, redirect_uri, updated_at)
			VALUES (?, 'user-1', ?, ?, 'id', 'secret', 'https://cb', datetime('now'))`,
			scope.HouseholdID()+":"+pid, scope.HouseholdID(), pid)
		recorder, ok := provider.(carttest.Calls)
		if !ok {
			t.Fatal("fake must implement Calls")
		}
		const prodID = "prod-571-t23-ok"
		const itemID = "item-571-t23-ok"
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", prodID, "T23OK", itemID)
		if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "571230000023", prodID, "global", ""); err != nil {
			t.Fatal(err)
		}
		insertManualShoppingItem(t, env.DB, "line-t23-ok", "user-1", itemID, 1)
		_ = coalescer.Drain(context.Background(), scope.HouseholdID(), 2*time.Second)
		beforeCalls := len(recorder.Calls())
		exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/export",
			`{"provider":"`+string(provider.ID())+`"}`, http.StatusOK)
		if len(recorder.Calls()) < beforeCalls+1 {
			t.Fatalf("provider Calls %d want >= %d", len(recorder.Calls()), beforeCalls+1)
		}
	})
}

// TestReplanAttentionRowKeysResolve — attentionGroups rowKeys resolve to items or offList.
func TestReplanAttentionRowKeysResolve(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerProductionShapeKroger(env)
	scope := primaryScope(t, env.DB)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-attn", "Attention Item", "item-571-attn")
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-attn-b", "Attention B", "item-571-attn-b")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-attn", `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-attn-b", `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	var tripSeq int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&tripSeq); err != nil {
		t.Fatal(err)
	}
	mustExecTest(t, env.DB, `INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, 'item:item-571-attn', ?), (?, 'item:item-571-attn-b', ?)`,
		scope.HouseholdID(), tripSeq, scope.HouseholdID(), tripSeq)
	seedCartLineFailedSend(t, env.DB, scope.HouseholdID(), "item-571-attn", "api_error")
	seedCartLineFailedSend(t, env.DB, scope.HouseholdID(), "item-571-attn-b", "store_sign_in")
	body := exchangeStatusJSON(t, handler, "/api/shopping-list?status=1&provider=kroger")
	var doc struct {
		Items           []map[string]any `json:"items"`
		OffList         []map[string]any `json:"offList"`
		AttentionGroups []struct {
			Count   int      `json:"count"`
			RowKeys []string `json:"rowKeys"`
		} `json:"attentionGroups"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	keys := map[string]struct{}{}
	for _, row := range doc.Items {
		if lk, ok := row["lineKey"].(string); ok {
			keys[lk] = struct{}{}
		}
	}
	for _, row := range doc.OffList {
		if id, ok := row["id"].(string); ok {
			keys[id] = struct{}{}
		}
	}
	for _, g := range doc.AttentionGroups {
		if g.Count != len(g.RowKeys) {
			t.Fatalf("count mismatch %#v", g)
		}
		for _, k := range g.RowKeys {
			if _, ok := keys[k]; !ok {
				t.Fatalf("rowKey %q not in items/offList", k)
			}
			assertExactlyOneLineKeyPlacement(t, doc.Items, doc.OffList, k)
		}
	}
	attnFromList := countReplanAttnFromListDoc(doc.Items, doc.OffList)
	if attnFromList != 2 {
		t.Fatalf("attnFromList %d want 2", attnFromList)
	}
	sumBody := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list/summary", "", http.StatusOK)
	var sum struct {
		NeedsAttention int `json:"needsAttention"`
	}
	if err := json.Unmarshal(sumBody, &sum); err != nil {
		t.Fatal(err)
	}
	if sum.NeedsAttention != 2 {
		t.Fatalf("summary needsAttention %d want 2", sum.NeedsAttention)
	}
}

// TestReplanAttentionStuckCount — attentionGroups.stuck matches stuck rows.
func TestReplanAttentionStuckCount(t *testing.T) {
	handler, env := setupTestWithDB(t)
	registerProductionShapeKroger(env)
	scope := primaryScope(t, env.DB)
	beginUsing(t, env.DB, time.Now())
	mustExecTest(t, env.DB, `UPDATE households SET trip_seq = trip_seq + 1 WHERE id = ?`, scope.HouseholdID())
	var tripSeq int
	if err := env.DB.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&tripSeq); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		itemID := fmt.Sprintf("item-571-stuck-%d", i)
		createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", fmt.Sprintf("prod-stuck-%d", i), fmt.Sprintf("Stuck %d", i), itemID)
		exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/"+itemID, `{"kind":"amount","value":2}`, http.StatusOK)
		key := shopping.ItemLineKey(itemID)
		mustExecTest(t, env.DB, `INSERT INTO attention_marks (household_id, line_key, flagged_trip) VALUES (?, ?, ?)`,
			scope.HouseholdID(), key, tripSeq-1)
		seedCartLineFailedSend(t, env.DB, scope.HouseholdID(), itemID, "api_error")
	}
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list?status=1&provider=kroger", "", http.StatusOK)
	var doc struct {
		AttentionGroups []struct {
			Stuck   int      `json:"stuck"`
			RowKeys []string `json:"rowKeys"`
		} `json:"attentionGroups"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatal(err)
	}
	stuckKeys := map[string]struct{}{
		"item:item-571-stuck-0": {},
		"item:item-571-stuck-1": {},
	}
	var found bool
	for _, g := range doc.AttentionGroups {
		hasStuckKey := false
		for _, k := range g.RowKeys {
			if _, ok := stuckKeys[k]; ok {
				hasStuckKey = true
			}
		}
		if !hasStuckKey {
			continue
		}
		found = true
		if g.Stuck != 2 {
			t.Fatalf("attention group with stuck keys has stuck=%d want 2 %#v", g.Stuck, g)
		}
	}
	if !found {
		t.Fatal("no attention group contains stuck keys")
	}
}

// TestReplanBasisStableShape — legacy basis bytes match master path; planBasis additive; list replan keys present.
func TestReplanBasisStableShape(t *testing.T) {
	handler, env := setupTestWithDB(t)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-571-28b", "T28", "item-571-28b")
	beginUsing(t, env.DB, time.Now())
	exchangeJSON(t, handler, http.MethodPut, "/api/restock/items/item-571-28b", `{"kind":"amount","value":2}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/fill", ``, http.StatusOK)
	req := Request[struct{}, struct{}]{Context: context.Background()}
	scope := primaryScope(t, env.DB)
	pantry := inventory.NewPantry(env.DB)
	shoppingList := shopping.NewStore(env.DB)
	provision, err := listmodel.LoadSnapshot(context.Background(), scope, pantry, shoppingList)
	if err != nil {
		t.Fatal(err)
	}
	ledger := cart.NewLedger(env.DB)
	masterRows, err := listmodel.PresentList(context.Background(), scope, listmodel.TargetProviderID(context.Background(), scope, providerQuery(req), env.Registry, nil), provision, ledger, env.Registry, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	body := exchangeJSON(t, handler, http.MethodGet, "/api/shopping-list", "", http.StatusOK)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	for _, master := range masterRows {
		if master.ItemID != "item-571-28b" {
			continue
		}
		var found map[string]any
		for _, candidate := range rows {
			if candidate["itemId"] == master.ItemID {
				found = candidate
				break
			}
		}
		if found == nil {
			t.Fatal("list row missing")
		}
		if master.Basis == nil {
			if _, ok := found["basis"]; ok {
				t.Fatal("row must omit basis when master omits it")
			}
		} else {
			masterBasis, err := json.Marshal(master.Basis)
			if err != nil {
				t.Fatal(err)
			}
			listBasis, err := json.Marshal(found["basis"])
			if err != nil {
				t.Fatal(err)
			}
			if string(listBasis) != string(masterBasis) {
				t.Fatalf("basis master %s row %s", masterBasis, listBasis)
			}
		}
		if _, ok := found["planBasis"]; !ok {
			t.Fatal("planBasis additive key missing")
		}
		if found["sent"] == nil {
			t.Fatal("missing sent")
		}
		if _, ok := found["canSendToCart"].(bool); !ok {
			t.Fatal("missing canSendToCart bool")
		}
		if _, ok := found["storeId"]; !ok {
			t.Fatal("missing storeId")
		}
		return
	}
	t.Fatal("master row not found")
}

// TestReplanAuthAndValidationErrors — unauthenticated 401; foreign household 404.
func TestReplanAuthAndValidationErrors(t *testing.T) {
	handler, db, cookie := accountsAuthedReplanHandler(t)
	foreign := cedarHousehold(t, db)
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, foreign).Scan(&count); err != nil {
		t.Fatal(err)
	}
	const unauthorized = `{"error":"Sign in to continue.","code":"unauthorized"}`
	for _, path := range []string{"/api/shopping-list", "/api/shopping-list/summary"} {
		rec := accountsDo(handler, http.MethodGet, path, "", nil, app.EntryPublic, "")
		if rec.Code != http.StatusUnauthorized || rec.Body.String() != unauthorized {
			t.Fatalf("%s unauth = %d %s", path, rec.Code, rec.Body.String())
		}
	}
	const notFound = `{"error":"Stockbot couldn't find that. It may have been removed.","code":"not_found"}`
	req := accountsRequest(http.MethodGet, "/api/shopping-list", cookie, nil, app.EntryPublic, "")
	req.Header.Set("X-Household-Id", foreign)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound || rec.Body.String() != notFound {
		t.Fatalf("foreign GET = %d %s", rec.Code, rec.Body.String())
	}
	var after int
	if err := db.QueryRow(`SELECT COUNT(*) FROM list_line_changes WHERE household_id = ?`, foreign).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if after != count {
		t.Fatal("count changed on 404")
	}
}
