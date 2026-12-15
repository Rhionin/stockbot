package restock

import (
	"context"
	"database/sql"
	"regexp"
	"strings"
	"testing"
)

type recordingQueryer struct {
	Queryer
	queries []recordedQuery
}

type recordedQuery struct {
	sql  string
	args []any
}

func (r *recordingQueryer) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	r.queries = append(r.queries, recordedQuery{query, args})
	return r.Queryer.QueryContext(ctx, query, args...)
}

func (r *recordingQueryer) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	r.queries = append(r.queries, recordedQuery{query, args})
	return r.Queryer.QueryRowContext(ctx, query, args...)
}

var scannedTable = regexp.MustCompile(`^SCAN (items|item_instances|consumption_events|stock_in_events|item_targets|shopping_list_items)\b`)

// A SCAN of a household table, or of a correlated subquery's inner table,
// reads every household's rows on each restock load.
func TestLoadQueriesDoNotScanHouseholdTables(t *testing.T) {
	_, db := newTestTargets(t)
	ctx := context.Background()
	scope := primaryScope(t, db)
	hid := scope.HouseholdID()
	insertProduct(t, db, "beans", "Beans")
	for _, stmt := range []string{
		`INSERT INTO items (id, user_id, household_id, product_id) VALUES ('item-beans', '` + hid + `', '` + hid + `', 'beans')`,
		`INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, goal_items, window_months, quantity_base_value, quantity_dimension)
			VALUES ('grp-beans', '` + hid + `', '` + hid + `', 'Beans', 'beans', 'same_as_ran_out', NULL, NULL, 500, 'mass')`,
		`INSERT INTO product_group_members (household_id, group_id, product_id) VALUES ('` + hid + `', 'grp-beans', 'beans')`,
		`INSERT INTO item_targets (household_id, item_id, kind, value) VALUES ('` + hid + `', 'item-beans', 'amount', 0)`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	rec := &recordingQueryer{Queryer: db}
	if _, err := Load(ctx, scope, rec); err != nil {
		t.Fatal(err)
	}
	if len(rec.queries) < 5 {
		t.Fatalf("recorded %d queries; Load no longer runs the statements this test locks", len(rec.queries))
	}
	sawGoal := false
	for _, q := range rec.queries {
		sawGoal = sawGoal || strings.Contains(q.sql, "product_group_members m")
		rows, err := db.Query("EXPLAIN QUERY PLAN "+q.sql, q.args...)
		if err != nil {
			t.Fatalf("explain: %v", err)
		}
		inCorrelated := map[int]bool{}
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			inCorrelated[id] = inCorrelated[parent] || strings.HasPrefix(detail, "CORRELATED")
			if inCorrelated[id] && strings.HasPrefix(detail, "SEARCH ") && strings.HasSuffix(detail, "(household_id=?)") {
				t.Errorf("correlated subquery searches a whole household per row: %s", detail)
			}
			if scannedTable.MatchString(detail) {
				t.Errorf("restock query scans a household table: %s\n%s", detail, strings.Join(strings.Fields(q.sql), " "))
			}
		}
		rows.Close()
	}
	if !sawGoal {
		t.Error("group goal query did not run")
	}
}
