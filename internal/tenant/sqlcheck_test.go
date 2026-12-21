package tenant

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
)

func TestHouseholdSchemaTablesRegistered(t *testing.T) {
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := app.RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	registered := make(map[string]bool, len(HouseholdTables))
	for _, name := range HouseholdTables {
		registered[name] = true
	}
	rows, err := conn.Query(`
		SELECT name FROM sqlite_master
		WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'`)
	if err != nil {
		t.Fatal(err)
	}
	var tables []string
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		tables = append(tables, table)
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for _, table := range tables {
		if GlobalTables[table] != "" {
			continue
		}
		info, err := conn.Query(`PRAGMA table_info(` + table + `)`)
		if err != nil {
			t.Fatal(err)
		}
		hasHousehold := false
		for info.Next() {
			var cid int
			var name, colType string
			var notnull, pk int
			var dflt any
			if err := info.Scan(&cid, &name, &colType, &notnull, &dflt, &pk); err != nil {
				info.Close()
				t.Fatal(err)
			}
			if strings.EqualFold(name, "household_id") {
				hasHousehold = true
				break
			}
		}
		info.Close()
		if err := info.Err(); err != nil {
			t.Fatal(err)
		}
		if hasHousehold && !registered[table] {
			t.Fatalf("table %q has household_id but is missing from tenant.HouseholdTables", table)
		}
	}
}

func TestUnscopedSQLLintPassesOnRepo(t *testing.T) {
	root := moduleRoot(t)
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) > 0 {
		t.Fatalf("unscoped household SQL:\n%s", strings.Join(problems, "\n"))
	}
}

func TestUnscopedSQLLintRejectsEveryHouseholdTable(t *testing.T) {
	for _, table := range HouseholdTables {
		table := table
		t.Run(table, func(t *testing.T) {
			selectSQL := "SELECT id FROM " + table + " WHERE id = ?"
			if got := CheckStatement(selectSQL); len(got) == 0 {
				t.Fatalf("select without household_id was allowed: %s", selectSQL)
			}
			updateSQL := "UPDATE " + table + " SET id = id WHERE id = ?"
			if got := CheckStatement(updateSQL); len(got) == 0 {
				t.Fatalf("update without household_id was allowed: %s", updateSQL)
			}
			deleteSQL := "DELETE FROM " + table + " WHERE id = ?"
			if got := CheckStatement(deleteSQL); len(got) == 0 {
				t.Fatalf("delete without household_id was allowed: %s", deleteSQL)
			}
			insertSQL := "INSERT INTO " + table + " (id) VALUES (?)"
			if got := CheckStatement(insertSQL); len(got) == 0 {
				t.Fatalf("insert without household_id was allowed: %s", insertSQL)
			}

			scopedSelect := "SELECT id FROM " + table + " WHERE household_id = ? AND id = ?"
			if got := CheckStatement(scopedSelect); len(got) != 0 {
				t.Fatalf("scoped select rejected: %v", got)
			}
			alias := "SELECT id FROM " + table + " AS t WHERE t.household_id = ?"
			if got := CheckStatement(alias); len(got) != 0 {
				t.Fatalf("aliased predicate rejected: %v", got)
			}
			scopedInsert := "INSERT INTO " + table + " (household_id, id) VALUES (?, ?)"
			if got := CheckStatement(scopedInsert); len(got) != 0 {
				t.Fatalf("scoped insert rejected: %v", got)
			}
		})
	}
}

// householdTablesIn is the table walk the production linter used to export.
// It stays in the test so the walk can be checked without an unused helper
// in sqlcheck.go.
func householdTablesIn(sqlText string) []string {
	set := householdSet()
	seen := map[string]bool{}
	var out []string
	for _, match := range tableAliasRef.FindAllStringSubmatch(sqlText, -1) {
		name := strings.ToLower(match[1])
		if !set[name] || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

func TestHouseholdTablesInListsEachHouseholdTableOnce(t *testing.T) {
	got := householdTablesIn(`
		SELECT id FROM items i
		JOIN items ON items.id = i.id
		JOIN products p ON p.id = i.product_id
		UPDATE categories SET name = name`)
	want := map[string]bool{"items": true, "categories": true}
	if len(got) != len(want) {
		t.Fatalf("tables = %v", got)
	}
	for _, name := range got {
		if !want[name] {
			t.Fatalf("tables = %v", got)
		}
	}
	if householdTablesIn("SELECT 1") != nil {
		t.Fatal("sql with no table named a household table")
	}
}

func TestUnscopedSQLLintAllowsGlobalCatalog(t *testing.T) {
	for table := range GlobalTables {
		sqlText := "SELECT id, name FROM " + table + " WHERE id = ?"
		if got := CheckStatement(sqlText); len(got) != 0 {
			t.Fatalf("%s: %v", table, got)
		}
	}
	joined := `
		SELECT p.name
		FROM products p
		JOIN items i ON i.product_id = p.id
		WHERE i.id = ?`
	if got := CheckStatement(joined); len(got) == 0 {
		t.Fatal("a join to items was treated as global")
	}
}

func TestUnscopedSQLLintRequiresEveryJoinedHouseholdTable(t *testing.T) {
	open := `
		SELECT ic.item_id, c.name
		FROM item_categories ic
		JOIN categories c ON c.id = ic.category_id
		WHERE ic.household_id = ?`
	got := CheckStatement(open)
	if len(got) == 0 {
		t.Fatal("a joined household table without household_id was allowed")
	}
	if !strings.Contains(got[0], "c") {
		t.Fatalf("report %q did not name the unconstrained alias", got[0])
	}
	scoped := `
		SELECT ic.item_id, c.name
		FROM item_categories ic
		JOIN categories c ON c.id = ic.category_id AND c.household_id = ic.household_id
		WHERE ic.household_id = ?`
	if got := CheckStatement(scoped); len(got) != 0 {
		t.Fatalf("scoped join rejected: %v", got)
	}
}

func TestUnscopedSQLLintAllowsPreMigrationGuard(t *testing.T) {
	sqlText := "SELECT COUNT(*) FROM items WHERE user_id NOT IN ('legacy', '')"
	if got := checkStatement(sqlText, "internal/app/household.go"); len(got) != 0 {
		t.Fatalf("guard rejected: %v", got)
	}
	if got := checkStatement(sqlText, "internal/inventory/inventory.go"); len(got) == 0 {
		t.Fatal("the same SQL was allowed outside the migration guard")
	}
}

func TestDirectScannerQueryIsAllowListed(t *testing.T) {
	sqlText := `
		SELECT d.id, d.household_id
		FROM devices d
		JOIN households h ON h.id = d.household_id
		WHERE d.kind = 'direct'
		  AND d.label = ?
		  AND d.revoked_at IS NULL
		  AND h.is_primary = 1`
	if got := checkStatement(sqlText, "internal/auth/scope.go"); len(got) != 0 {
		t.Fatalf("scanner lookup rejected: %v", got)
	}
}

func TestUnscopedSQLReportStaysShort(t *testing.T) {
	sqlText := "SELECT id FROM items WHERE note = '" + strings.Repeat("a", 220) + "'"
	got := CheckStatement(sqlText)
	if len(got) != 1 || !strings.Contains(got[0], "...") {
		t.Fatalf("report = %v", got)
	}
}

func TestScanRepoReportsParseErrorsAndUnscopedSQL(t *testing.T) {
	root := t.TempDir()
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(root, "frontend"), 0o755); err != nil {
		t.Fatal(err)
	}
	write("bad.go", "package p\nfunc (")
	write("leak.go", "package p\nconst q = `SELECT id FROM items WHERE id = ?`\n")
	write("leak_test.go", "package p\nconst q = `SELECT id FROM items WHERE id = ?`\n")
	if err := os.WriteFile(filepath.Join(root, "frontend", "skip.go"), []byte("package p\nconst q = `SELECT id FROM items`\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	var parse, sql bool
	for _, problem := range problems {
		if strings.Contains(problem, "bad.go") {
			parse = true
		}
		if strings.Contains(problem, "leak.go") && strings.Contains(problem, "unscoped") {
			sql = true
		}
		if strings.Contains(problem, "frontend") || strings.Contains(problem, "leak_test.go") {
			t.Fatalf("skipped file reported: %s", problem)
		}
	}
	if !parse || !sql {
		t.Fatalf("problems = %v", problems)
	}
}

func moduleRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("go.mod not found")
		}
		dir = parent
	}
}

func writeFixture(t *testing.T, root, rel, body string) {
	t.Helper()
	path := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

const ownedWriteSQL = "package p\nconst q = `UPDATE provider_connections SET state = 'x' WHERE household_id = ?`\n"

func TestTableOwnershipRejectsWriteOutsideOwner(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "internal/server/rogue.go", ownedWriteSQL)
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 1 || !strings.Contains(problems[0], "provider_connections") || !strings.Contains(problems[0], "internal/cart/connection") {
		t.Fatalf("problems = %v", problems)
	}
}

func TestTableOwnershipAllowsOwnerReadsAndExceptions(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "internal/cart/connection/own.go", ownedWriteSQL)
	writeFixture(t, root, "internal/server/read.go", "package p\nconst q = `SELECT state FROM provider_connections WHERE household_id = ?`\n")
	writeFixture(t, root, "internal/app/kroger_cutover.go", ownedWriteSQL)
	writeFixture(t, root, "internal/app/kroger_legacy_connection_cleanup.go", "package p\nconst q = `DELETE FROM provider_connections WHERE household_id = ?`\n")
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 0 {
		t.Fatalf("problems = %v", problems)
	}
}

func TestTableOwnershipHouseholdSettings(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "internal/rogue/write.go", "package p\nconst q = `INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)`\n")
	writeFixture(t, root, "internal/rogue/delete.go", "package p\nconst q = `DELETE FROM household_settings WHERE household_id = ? AND key = ?`\n")
	writeFixture(t, root, "internal/rogue/read.go", "package p\nconst q = `SELECT value FROM household_settings WHERE household_id = ? AND key = ?`\n")
	writeFixture(t, root, "internal/householdsettings/own.go", "package p\nconst q = `DELETE FROM household_settings WHERE household_id = ? AND key = ?`\n")
	writeFixture(t, root, "internal/app/replan_032.go", "package p\nconst q = `INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)`\n")
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 2 {
		t.Fatalf("problems = %v", problems)
	}
	for _, p := range problems {
		if !strings.Contains(p, "internal/rogue/write.go") && !strings.Contains(p, "internal/rogue/delete.go") {
			t.Fatalf("unexpected problem %q", p)
		}
		if !strings.Contains(p, "internal/householdsettings") {
			t.Fatalf("problem does not name the owner: %q", p)
		}
	}
}

func TestTableOwnershipItems(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "internal/rogue/write.go", "package p\nconst q = `UPDATE items SET shelved = 1 WHERE household_id = ?`\n")
	writeFixture(t, root, "internal/rogue/read.go", "package p\nconst q = `SELECT id FROM items WHERE household_id = ?`\n")
	writeFixture(t, root, "internal/inventory/own.go", "package p\nconst q = `DELETE FROM items WHERE household_id = ? AND id = ?`\n")
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 1 || !strings.Contains(problems[0], "internal/rogue/write.go") || !strings.Contains(problems[0], "internal/inventory") {
		t.Fatalf("problems = %v", problems)
	}
}

func TestTableOwnershipConsumptionEvents(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "internal/rogue/write.go", "package p\nconst q = `DELETE FROM consumption_events WHERE household_id = ?`\n")
	writeFixture(t, root, "internal/rogue/read.go", "package p\nconst q = `SELECT consumed_at FROM consumption_events WHERE household_id = ?`\n")
	writeFixture(t, root, "internal/consumption/own.go", "package p\nconst q = `DELETE FROM consumption_events WHERE household_id = ?`\n")
	problems, err := ScanRepo(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 1 || !strings.Contains(problems[0], "internal/rogue/write.go") || !strings.Contains(problems[0], "internal/consumption") {
		t.Fatalf("problems = %v", problems)
	}
}
