package scan_test

import (
	"github.com/Rhionin/stockbot/internal/scan"
	"strings"
	"testing"
)

func TestScanEntriesStatusIndexServesQueueAndHistory(t *testing.T) {
	_, db, scope := newTestQueue(t)

	var cols []string
	rows, err := db.Query(`SELECT name FROM pragma_index_info('scan_entries_household_status_scanned') ORDER BY seqno`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		cols = append(cols, name)
	}
	if got := strings.Join(cols, ","); got != "household_id,status,scanned_at" {
		t.Fatalf("index columns = %q", got)
	}

	cases := []struct {
		name   string
		open   bool
		status scan.ScanStatus
		before string
	}{
		{"queue", true, "", ""},
		{"history", false, scan.Committed, ""},
		{"history with before", false, scan.Cancelled, "some-scan"},
	}
	for _, c := range cases {
		query, args := scan.ListQuery(scope, c.open, c.status, c.before)
		pr, err := db.Query("EXPLAIN QUERY PLAN "+query, args...)
		if err != nil {
			t.Fatal(err)
		}
		var plan strings.Builder
		for pr.Next() {
			var id, parent, unused int
			var detail string
			if err := pr.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			plan.WriteString(detail + "\n")
		}
		pr.Close()
		if !strings.Contains(plan.String(), "scan_entries_household_status_scanned") {
			t.Fatalf("%s plan does not use the index:\n%s", c.name, plan.String())
		}
	}
}
