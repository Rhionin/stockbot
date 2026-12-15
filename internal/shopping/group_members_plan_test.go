package shopping_test

import (
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/shopping"
)

func TestGroupMembersQueryPlanIsKeyed(t *testing.T) {
	deps := newTestStore(t)
	query, args := shopping.GroupMembersSQL()
	rows, err := deps.db.Query("EXPLAIN QUERY PLAN "+query, args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	sawInstanceIndex := false
	sawItemLookup := false
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(detail, "SCAN ") {
			t.Errorf("group choice query scans a table: %s", detail)
		}
		keyedInstances := strings.Contains(detail, "item_instances_live_item (household_id=? AND item_id=?)")
		if strings.Contains(detail, "item_instances") && !keyedInstances {
			t.Errorf("instance lookup is not keyed by item: %s", detail)
		}
		sawInstanceIndex = sawInstanceIndex || keyedInstances
		if strings.HasPrefix(detail, "SEARCH i3 ") {
			if !strings.Contains(detail, "items_household_product (household_id=? AND product_id=?)") {
				t.Errorf("live-count item lookup is not keyed by product: %s", detail)
			}
			sawItemLookup = true
		}
		householdOnly := strings.HasSuffix(detail, "(household_id=?)")
		outerItems := strings.HasPrefix(detail, "SEARCH i USING INDEX items_household_product ")
		if strings.HasPrefix(detail, "SEARCH ") && householdOnly && !outerItems && !strings.Contains(detail, "product_group_members") {
			t.Errorf("group choice query searches a whole household: %s", detail)
		}
	}
	if !sawInstanceIndex {
		t.Error("group choice query does not search item_instances by item")
	}
	if !sawItemLookup {
		t.Error("group choice query does not look up items by product")
	}
}
