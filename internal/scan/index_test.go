package scan_test

import (
	"strings"
	"testing"
)

func TestScanEntriesStatusIndexServesQueueAndHistory(t *testing.T) {
	_, db, _ := newTestQueue(t)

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

	for name, where := range map[string]string{
		"queue":   `status IN ('pending', 'flagged', 'qr')`,
		"history": `status = 'committed' AND (scanned_at, id) < ('2030', 'x') ORDER BY scanned_at DESC, id DESC LIMIT 40`,
	} {
		var plan strings.Builder
		pr, err := db.Query(`EXPLAIN QUERY PLAN SELECT id FROM scan_entries WHERE household_id = 'h' AND ` + where)
		if err != nil {
			t.Fatal(err)
		}
		for pr.Next() {
			var id, parent, unused int
			var detail string
			if err := pr.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			plan.WriteString(detail + "\n")
		}
		pr.Close()
		if !strings.Contains(plan.String(), "scan_entries_household_status_scanned") || strings.Contains(plan.String(), "SCAN scan_entries") {
			t.Fatalf("%s plan does not use the index:\n%s", name, plan.String())
		}
	}
}
