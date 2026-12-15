package inventory_test

import (
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/inventory"
)

func TestGroupSummariesQueryPlanHasNoScanOfStockTables(t *testing.T) {
	_, _, db := newTestPantry(t)
	query, args := inventory.GroupSummariesSQL()
	rows, err := db.Query("EXPLAIN QUERY PLAN "+query, args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	sawInstanceIndex := false
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(detail, "SEARCH ") && !strings.Contains(detail, "product_group_members") && strings.HasSuffix(detail, "(household_id=?)") {
			t.Errorf("groups query searches a whole household: %s", detail)
		}
		if strings.HasPrefix(detail, "SCAN ") {
			t.Errorf("groups query scans a table: %s", detail)
		}
		keyed := strings.Contains(detail, "item_instances_live_item (household_id=? AND item_id=?)")
		if strings.Contains(detail, "item_instances") && !keyed {
			t.Errorf("instance lookup is not keyed by item: %s", detail)
		}
		sawInstanceIndex = sawInstanceIndex || keyed
	}
	if !sawInstanceIndex {
		t.Error("groups query does not search item_instances by item")
	}
}
