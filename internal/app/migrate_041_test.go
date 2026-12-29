package app

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
)

func openPre041(t *testing.T) (*sql.DB, string) {
	t.Helper()
	conn, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := RunMigrationsThrough(conn, oneItemMigration); err != nil {
		t.Fatal(err)
	}
	var household string
	if err := conn.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&household); err != nil {
		t.Fatal(err)
	}
	return conn, household
}

func mustExec(t *testing.T, conn *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := conn.Exec(query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

func count041(t *testing.T, conn *sql.DB, query string, args ...any) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func seedItem(t *testing.T, conn *sql.DB, id, household, user, product string, shelved int, created string) {
	t.Helper()
	mustExec(t, conn, `INSERT INTO items (id, user_id, product_id, household_id, shelved, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id, user, product, household, shelved, created)
}

func seedStock(t *testing.T, conn *sql.DB, itemID, household string, live, removed int) {
	t.Helper()
	for i := 0; i < live+removed; i++ {
		var removedAt any
		if i >= live {
			removedAt = "2026-02-01T00:00:00Z"
		}
		mustExec(t, conn, `INSERT INTO item_instances (id, item_id, stock_in_at, removed_at, household_id) VALUES (?, ?, '2026-01-01T00:00:00Z', ?, ?)`,
			itemID+"-inst-"+string(rune('a'+i)), itemID, removedAt, household)
		mustExec(t, conn, `INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id) VALUES (?, ?, 'p', 'in', 1, '2026-01-01T00:00:00Z', 'manual', ?)`,
			itemID+"-move-"+string(rune('a'+i)), itemID, household)
	}
}

func TestMigration041MergesDuplicateItems(t *testing.T) {
	conn, hh := openPre041(t)
	const other = "0190bbbb-cccc-7000-8000-0000000004c1"
	mustExec(t, conn, `INSERT INTO households (id, name, created_at, channel_key, is_primary) VALUES (?, 'other', '2026-01-01T00:00:00Z', 'other-key', 0)`, other)

	// Three rows for one product: a hidden one with the most history, and two
	// shelved ones. The older shelved row with more moves is kept.
	seedItem(t, conn, "hidden", hh, "acct-1", "oats", 1, "2025-01-01T00:00:00Z")
	seedStock(t, conn, "hidden", hh, 4, 0)
	seedItem(t, conn, "keep", hh, hh, "oats", 0, "2025-06-01T00:00:00Z")
	seedStock(t, conn, "keep", hh, 2, 1)
	seedItem(t, conn, "third", hh, "dev-1", "oats", 0, "2025-07-01T00:00:00Z")
	seedStock(t, conn, "third", hh, 1, 0)
	mustExec(t, conn, `UPDATE items SET target_quantity = 5, replenishment_mode = 'target' WHERE id = 'keep'`)
	mustExec(t, conn, `UPDATE items SET target_quantity = 9 WHERE id = 'third'`)
	// An item with no target anywhere takes the duplicate's quantity.
	seedItem(t, conn, "t-a", hh, "acct-1", "tea", 0, "2025-01-01T00:00:00Z")
	seedItem(t, conn, "t-b", hh, "dev-1", "tea", 0, "2025-02-01T00:00:00Z")
	mustExec(t, conn, `UPDATE items SET target_quantity = 3, replenishment_mode = 'manual' WHERE id = 't-b'`)
	// The same product in another household stays separate.
	seedItem(t, conn, "other-oats", other, other, "oats", 0, "2025-01-01T00:00:00Z")
	seedStock(t, conn, "other-oats", other, 1, 0)

	mustExec(t, conn, `INSERT INTO item_targets (household_id, item_id, kind, value) VALUES (?, 'keep', 'amount', 4), (?, 'third', 'amount', 8), (?, 'hidden', 'months', 2)`, hh, hh, hh)
	mustExec(t, conn, `INSERT INTO item_targets (household_id, item_id, kind, value) VALUES (?, 't-b', 'amount', 6)`, hh)
	mustExec(t, conn, `INSERT INTO categories (id, household_id, name, name_key) VALUES ('c1', ?, 'Pantry', 'pantry'), ('c2', ?, 'Breakfast', 'breakfast')`, hh, hh)
	mustExec(t, conn, `INSERT INTO item_categories (household_id, item_id, category_id, source) VALUES (?, 'keep', 'c1', 'user'), (?, 'hidden', 'c1', 'suggested'), (?, 'hidden', 'c2', 'user')`, hh, hh, hh)
	mustExec(t, conn, `INSERT INTO consumption_events (id, item_id, consumed_at, household_id) VALUES ('ce1', 'hidden', '2026-01-02T00:00:00Z', ?)`, hh)

	// Unbought lines: same source merge to the larger quantity; a different
	// source stays; bought lines move unchanged.
	mustExec(t, conn, `INSERT INTO shopping_list_items (id, user_id, item_id, quantity, source, household_id, created_at) VALUES
		('l-keep', ?, 'keep', 2, 'auto', ?, '2026-01-01T00:00:00Z'),
		('l-hidden', ?, 'hidden', 5, 'auto', ?, '2026-01-02T00:00:00Z'),
		('l-manual', ?, 'third', 1, 'manual', ?, '2026-01-02T00:00:00Z')`, hh, hh, hh, hh, hh, hh)
	mustExec(t, conn, `INSERT INTO shopping_list_items (id, user_id, item_id, quantity, source, household_id, purchased_at) VALUES ('l-bought', ?, 'hidden', 3, 'auto', ?, '2026-01-03T00:00:00Z')`, hh, hh)
	mustExec(t, conn, `INSERT INTO shopping_list_entry_adjustments (entry_id, provider_id, quantity, household_id) VALUES ('l-hidden', 'kroger', 4, ?)`, hh)
	mustExec(t, conn, `INSERT INTO cart_line_results (household_id, provider_id, item_id, entry_id, status, attempted_at) VALUES (?, 'kroger', 'hidden', 'l-hidden', 'added', '2026-01-04T00:00:00Z')`, hh)
	mustExec(t, conn, `INSERT INTO fulfillment_ledger (household_id, provider_id, item_id, requested_quantity, ledger_boundary) VALUES (?, 'kroger', 'third', 2, '2026-01-01T00:00:00Z')`, hh)
	mustExec(t, conn, `INSERT INTO brand_preferences (user_id, need_key, item_id, household_id) VALUES ('u', 'need-oats', 'hidden', ?)`, hh)

	liveBefore := count41Live(t, conn, hh, "oats")
	if err := RunMigrations(conn); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	if n := count041(t, conn, `SELECT COUNT(*) FROM items WHERE household_id = ? AND product_id = 'oats'`, hh); n != 1 {
		t.Fatalf("oats rows = %d, want 1", n)
	}
	if id := stringQ(t, conn, `SELECT id FROM items WHERE household_id = '`+hh+`' AND product_id = 'oats'`); id != "keep" {
		t.Fatalf("kept = %q, want keep (on the shelf, most moves)", id)
	}
	if got := count41Live(t, conn, hh, "oats"); got != liveBefore || got != 7 {
		t.Fatalf("live stock = %d (before %d), want 7", got, liveBefore)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM stock_moves WHERE item_id = 'keep'`); n != 3+4+1 {
		t.Fatalf("moves on kept = %d, want 8", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM consumption_events WHERE item_id = 'keep'`); n != 1 {
		t.Fatalf("consumption on kept = %d", n)
	}
	if v := count041(t, conn, `SELECT CAST(value AS INTEGER) FROM item_targets WHERE item_id = 'keep'`); v != 4 {
		t.Fatalf("kept target = %d, want 4", v)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM item_targets WHERE item_id IN ('hidden', 'third')`); n != 0 {
		t.Fatalf("targets left on removed rows = %d", n)
	}
	if n := count041(t, conn, `SELECT target_quantity FROM items WHERE id = 'keep'`); n != 5 {
		t.Fatalf("kept target_quantity = %d, want 5", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM item_categories WHERE item_id = 'keep'`); n != 2 {
		t.Fatalf("categories = %d, want 2", n)
	}
	if src := stringQ(t, conn, `SELECT source FROM item_categories WHERE item_id = 'keep' AND category_id = 'c1'`); src != "user" {
		t.Fatalf("clashing category source = %q, want the kept row's", src)
	}
	if n := count041(t, conn, `SELECT quantity FROM shopping_list_items WHERE id = 'l-keep'`); n != 5 {
		t.Fatalf("merged line quantity = %d, want 5", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM shopping_list_items WHERE id = 'l-hidden'`); n != 0 {
		t.Fatal("duplicate unbought line was not removed")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM shopping_list_items WHERE id = 'l-manual' AND item_id = 'keep' AND quantity = 1`); n != 1 {
		t.Fatal("manual line should stay separate and move to the kept item")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM shopping_list_items WHERE id = 'l-bought' AND item_id = 'keep' AND quantity = 3`); n != 1 {
		t.Fatal("bought line should move unchanged")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM shopping_list_entry_adjustments WHERE entry_id = 'l-keep' AND quantity = 4`); n != 1 {
		t.Fatal("adjustment should follow the merged line")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM cart_line_results WHERE entry_id = 'l-keep' AND item_id = 'keep'`); n != 1 {
		t.Fatal("cart result should point at the kept item and merged line")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM fulfillment_ledger WHERE item_id = 'keep'`); n != 1 {
		t.Fatal("ledger row should move to the kept item")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM brand_preferences WHERE item_id = 'keep'`); n != 1 {
		t.Fatal("brand preference should follow the kept item")
	}

	if n := count041(t, conn, `SELECT COUNT(*) FROM items WHERE household_id = ? AND product_id = 'tea'`, hh); n != 1 {
		t.Fatal("tea not merged")
	}
	if n := count041(t, conn, `SELECT target_quantity FROM items WHERE id = 't-a'`); n != 3 {
		t.Fatalf("tea target_quantity = %d, want 3", n)
	}
	if m := stringQ(t, conn, `SELECT replenishment_mode FROM items WHERE id = 't-a'`); m != "manual" {
		t.Fatalf("tea mode = %q", m)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM item_targets WHERE item_id = 't-a'`); n != 1 {
		t.Fatal("tea item target should move to the kept row")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM items WHERE id = 'other-oats'`); n != 1 {
		t.Fatal("other household's item was changed")
	}
	if n := count41Live(t, conn, other, "oats"); n != 1 {
		t.Fatalf("other household stock = %d", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM migration_backup_dedup_items WHERE id != kept_id`); n != 3 {
		t.Fatalf("backed-up duplicates = %d, want 3", n)
	}
	if _, err := conn.Exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES ('dup', 'someone', 'oats', ?)`, hh); err == nil {
		t.Fatal("a second item for the same product was accepted")
	}
}

func count41Live(t *testing.T, conn *sql.DB, hh, product string) int {
	t.Helper()
	return count041(t, conn, `SELECT COUNT(*) FROM item_instances x JOIN items i ON i.id = x.item_id
		WHERE i.household_id = ? AND i.product_id = ? AND x.removed_at IS NULL`, hh, product)
}

func stringQ(t *testing.T, conn *sql.DB, query string) string {
	t.Helper()
	var s string
	if err := conn.QueryRow(query).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestMigration041KeepsShelvedRowOverHiddenOne(t *testing.T) {
	conn, hh := openPre041(t)
	seedItem(t, conn, "hidden", hh, "a", "rice", 1, "2025-01-01T00:00:00Z")
	seedStock(t, conn, "hidden", hh, 5, 0)
	seedItem(t, conn, "shelf", hh, "b", "rice", 0, "2025-03-01T00:00:00Z")
	if err := RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	if id := stringQ(t, conn, `SELECT id FROM items WHERE product_id = 'rice'`); id != "shelf" {
		t.Fatalf("kept %q, want shelf", id)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM item_instances WHERE item_id = 'shelf'`); n != 5 {
		t.Fatalf("stock on kept = %d, want 5", n)
	}
}

func TestMigration041WithoutDuplicatesOnlyAddsTheIndex(t *testing.T) {
	conn, hh := openPre041(t)
	seedItem(t, conn, "a", hh, hh, "oats", 0, "2025-01-01T00:00:00Z")
	seedStock(t, conn, "a", hh, 2, 0)
	seedItem(t, conn, "b", hh, hh, "rice", 1, "2025-01-01T00:00:00Z")
	snap := func() string {
		rows, err := conn.Query(`SELECT id || user_id || product_id || shelved FROM items ORDER BY id`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var parts []string
		for rows.Next() {
			var s string
			rows.Scan(&s)
			parts = append(parts, s)
		}
		return strings.Join(parts, ",")
	}
	before := snap()
	if err := RunMigrations(conn); err != nil {
		t.Fatal(err)
	}
	if snap() != before || count041(t, conn, `SELECT COUNT(*) FROM item_instances`) != 2 {
		t.Fatal("rows changed without duplicates")
	}
	if count041(t, conn, `SELECT COUNT(*) FROM migration_backup_dedup_items`) != 0 {
		t.Fatal("backup rows written without duplicates")
	}
}

func TestMigration041FailedCheckRollsBack(t *testing.T) {
	conn, hh := openPre041(t)
	seedItem(t, conn, "a", hh, "x", "oats", 0, "2025-01-01T00:00:00Z")
	seedItem(t, conn, "b", hh, "y", "oats", 0, "2025-02-01T00:00:00Z")
	seedStock(t, conn, "b", hh, 2, 0)
	orig := prepareMigrationSQL
	t.Cleanup(func() { prepareMigrationSQL = orig })
	prepareMigrationSQL = func(name, sqlText string) string {
		if name == oneItemMigration {
			return sqlText + "\nDELETE FROM item_instances;\n"
		}
		return sqlText
	}
	err := RunMigrations(conn)
	if err == nil || !strings.Contains(err.Error(), "nothing was changed") {
		t.Fatalf("err = %v, want a stopped-merge error", err)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM items WHERE product_id = 'oats'`); n != 2 {
		t.Fatalf("items = %d, want both rows back", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM item_instances`); n != 2 {
		t.Fatalf("instances = %d, want 2", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM schema_migrations WHERE filename = ?`, oneItemMigration); n != 0 {
		t.Fatal("migration was recorded")
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM sqlite_master WHERE name = 'migration_backup_dedup_items'`); n != 0 {
		t.Fatal("backup table survived the rollback")
	}
}

func TestMigration041FailedBackupStopsBeforeAnyChange(t *testing.T) {
	conn, hh := openPre041(t)
	seedItem(t, conn, "a", hh, "x", "oats", 0, "2025-01-01T00:00:00Z")
	seedItem(t, conn, "b", hh, "y", "oats", 0, "2025-02-01T00:00:00Z")
	orig := snapshotOneItemDB
	t.Cleanup(func() { snapshotOneItemDB = orig })
	snapshotOneItemDB = func(*sql.DB) error { return errors.New("disk full") }
	if err := RunMigrations(conn); err == nil || !strings.Contains(err.Error(), "disk full") {
		t.Fatalf("err = %v", err)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM items WHERE product_id = 'oats'`); n != 2 {
		t.Fatalf("items = %d, want 2", n)
	}
	if n := count041(t, conn, `SELECT COUNT(*) FROM schema_migrations WHERE filename = ?`, oneItemMigration); n != 0 {
		t.Fatal("migration was recorded")
	}
}
