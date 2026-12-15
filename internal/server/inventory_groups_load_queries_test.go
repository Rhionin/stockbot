package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"testing"
)

// The Inventory page loads the groups list and the restock snapshot with the
// rest. Each must cost the same number of SQL statements for a few groups as
// for many, so a large household does not queue hundreds of round trips.
func TestGroupsAndRestockQueryCountDoesNotGrowWithGroups(t *testing.T) {
	db := openCountingDB(t)
	handler, env := setupOnDB(t, db, nil)
	finishOpening(env)

	seeded := 0
	seed := func(groups int) {
		for ; seeded < groups; seeded++ {
			ids := []string{}
			for m := 0; m < 2+seeded%3; m++ {
				productID := fmt.Sprintf("prod-grp-%d-%d", seeded, m)
				itemID := fmt.Sprintf("item-grp-%d-%d", seeded, m)
				seedShelfItem(env, productID, fmt.Sprintf("Brand%d Food%d", m, seeded), itemID)
				mustExecTest(t, db, `INSERT INTO item_instances (id, item_id, stock_in_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
					fmt.Sprintf("inst-grp-%d-%d", seeded, m), itemID)
				mustExecTest(t, db, `INSERT INTO consumption_events (id, item_id, consumed_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
					fmt.Sprintf("cons-grp-%d-%d", seeded, m), itemID)
				ids = append(ids, productID)
			}
			quoted, err := json.Marshal(ids)
			if err != nil {
				t.Fatal(err)
			}
			body := fmt.Sprintf(`{"name":"Group %d","productIds":%s}`, seeded, quoted)
			var created struct {
				ID string `json:"id"`
			}
			if err := json.Unmarshal(exchangeJSON(t, handler, http.MethodPost, "/api/groups", body, http.StatusCreated), &created); err != nil {
				t.Fatal(err)
			}
			if seeded%2 == 0 {
				exchangeJSON(t, handler, http.MethodPut, "/api/groups/"+created.ID+"/target", `{"kind":"items","value":2}`, http.StatusOK)
			}
			if seeded%3 == 0 {
				exchangeJSON(t, handler, http.MethodPut, "/api/groups/"+created.ID+"/members/"+ids[0]+"/restock", `{"noRestock":true}`, http.StatusOK)
			}
		}
	}
	paths := []string{"/api/groups", "/api/restock"}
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

	seed(4)
	few := counts()
	seed(24)
	many := counts()
	t.Logf("statements for 4 groups: %v; for 24 groups: %v", few, many)
	for _, path := range paths {
		if many[path] != few[path] {
			t.Errorf("%s ran %d statements for 4 groups and %d for 24", path, few[path], many[path])
		}
	}

	var groups []json.RawMessage
	if err := json.Unmarshal(exchangeJSON(t, handler, http.MethodGet, "/api/groups", "", http.StatusOK), &groups); err != nil {
		t.Fatal(err)
	}
	if len(groups) != 24 {
		t.Fatalf("listed %d groups, want 24", len(groups))
	}
	sawGoal, sawNoRestock := false, false
	for _, raw := range groups {
		var g struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Target  any    `json:"target"`
			Members []struct {
				Name      string `json:"name"`
				OnHand    int    `json:"onHand"`
				ItemID    string `json:"itemId"`
				NoRestock bool   `json:"noRestock"`
			} `json:"members"`
		}
		if err := json.Unmarshal(raw, &g); err != nil {
			t.Fatal(err)
		}
		sawGoal = sawGoal || g.Target != nil
		for _, m := range g.Members {
			sawNoRestock = sawNoRestock || m.NoRestock
			if m.OnHand != 1 || m.ItemID == "" {
				t.Errorf("%s member %s: onHand %d item %q, want 1 on hand and an item", g.Name, m.Name, m.OnHand, m.ItemID)
			}
		}
		single := exchangeJSON(t, handler, http.MethodGet, "/api/groups/"+g.ID, "", http.StatusOK)
		var want, got map[string]any
		if err := json.Unmarshal(single, &want); err != nil {
			t.Fatal(err)
		}
		for _, detailOnly := range []string{"usage", "defaultKind", "defaultMonths"} {
			delete(want, detailOnly)
		}
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s differs between the list and the single-group load:\nlist:   %s\nsingle: %s", g.Name, raw, single)
		}
	}
	if !sawGoal || !sawNoRestock {
		t.Errorf("fixture lacks coverage: goal %v, restock off %v", sawGoal, sawNoRestock)
	}
}
