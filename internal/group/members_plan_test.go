package group

import (
	"strings"
	"testing"
)

func TestMembersQueryPlanHasNoScanOfStockTables(t *testing.T) {
	_, _, db := newTestGroups(t)
	rows, err := db.Query("EXPLAIN QUERY PLAN "+membersQuery, membersArgs("h", "")...)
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
		if strings.Contains(detail, "item_instances") && !strings.Contains(detail, "item_instances_live_item (household_id=? AND item_id=?)") {
			t.Errorf("instance lookup is not keyed by item: %s", detail)
		}
		sawInstanceIndex = sawInstanceIndex || strings.Contains(detail, "item_instances_live_item (household_id=? AND item_id=?)")
		if strings.HasPrefix(detail, "SEARCH ") && !strings.Contains(detail, "product_group_members") && strings.HasSuffix(detail, "(household_id=?)") {
			t.Errorf("members query searches a whole household: %s", detail)
		}
		if strings.HasPrefix(detail, "SCAN ") {
			t.Errorf("members query scans a table: %s", detail)
		}
	}
	if !sawInstanceIndex {
		t.Error("members query does not search item_instances by item")
	}
}
