package main

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// TestStartAppliesMigration032AndReplansList exercises the real start(stop)
// path: a pantry file still on schema 031 gets migration 032 on boot and the
// one-time app.ReplanAfterGroupGoals pass removes a stale solo auto line.
func TestStartAppliesMigration032AndReplansList(t *testing.T) {
	quietSite(t)
	lan := freeAddr(t)
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "pantry.db")
	seedPre032StaleSoloList(t, dbPath)

	t.Setenv("DB_PATH", dbPath)
	t.Setenv("SETUP_DIR", dir)
	t.Setenv("LAN_LISTEN_ADDR", lan)
	t.Setenv("PUBLIC_LISTEN_ADDR", "off")
	t.Setenv("DISABLE_EXTERNAL_PRODUCT_LOOKUP", "true")
	t.Setenv("DISABLE_KROGER", "true")

	stop := make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- start(stop) }()
	waitHealth(t, lan, done)
	close(stop)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(8 * time.Second):
		t.Fatal("server did not shut down")
	}

	db, err := app.OpenSQLite(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var hid string
	if err := db.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&hid); err != nil {
		t.Fatal(err)
	}
	if !columnExistsStartup(t, db, "product_groups", "goal_items") {
		t.Fatal("migration 032 did not run on start")
	}
	var solo int
	if err := db.QueryRow(`SELECT COUNT(*) FROM shopping_list_items WHERE household_id = ? AND id = 'line-solo-boot'`, hid).Scan(&solo); err != nil {
		t.Fatal(err)
	}
	if solo != 0 {
		t.Fatalf("stale solo auto line still on the list after start: count=%d", solo)
	}
	var replan string
	if err := db.QueryRow(`SELECT value FROM household_settings WHERE household_id = ? AND key = 'list_replan_032'`, hid).Scan(&replan); err != nil {
		t.Fatalf("list_replan_032 not recorded: %v", err)
	}
	if replan == "" {
		t.Fatal("list_replan_032 value is empty")
	}
}

func seedPre032StaleSoloList(t *testing.T, dbPath string) {
	t.Helper()
	conn, err := app.OpenSQLite(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := app.RunMigrationsThrough(conn, "032_group_goals.sql"); err != nil {
		t.Fatalf("migrations through 031: %v", err)
	}
	var hid string
	if err := conn.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&hid); err != nil {
		t.Fatal(err)
	}
	scope, err := tenant.New(hid)
	if err != nil {
		t.Fatal(err)
	}
	catalog := product.NewCatalog(conn)
	stockInItem(t, conn, catalog, scope, "prod-boot-a", "BootA", "item-boot-a")
	stockInItem(t, conn, catalog, scope, "prod-boot-b", "BootB", "item-boot-b")
	execStartup(t, conn, `INSERT INTO product_groups (id, household_id, user_id, name, name_key) VALUES ('grp-boot', ?, ?, 'Boot', 'boot')`, hid, hid)
	execStartup(t, conn, `INSERT INTO product_group_members (household_id, group_id, product_id) VALUES (?, 'grp-boot', 'prod-boot-a'), (?, 'grp-boot', 'prod-boot-b')`, hid, hid)
	execStartup(t, conn, `INSERT INTO item_targets (household_id, item_id, kind, value) VALUES (?, 'item-boot-a', 'amount', 2)`, hid)
	started := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	execStartup(t, conn, `INSERT INTO household_settings (household_id, key, value) VALUES (?, 'onboarding_started_at', ?)
		ON CONFLICT(household_id, key) DO UPDATE SET value = excluded.value`, hid, started)
	execStartup(t, conn, `INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source, created_at)
		VALUES ('line-solo-boot', ?, ?, 'item-boot-a', 1, 'auto', datetime('now'))`, hid, hid)
}

func stockInItem(t *testing.T, db *sql.DB, catalog *product.Catalog, scope tenant.Scope, productID, productName, itemID string) {
	t.Helper()
	ctx := context.Background()
	if err := catalog.CreateProduct(ctx, product.Product{
		ID:            productID,
		Name:          productName,
		Category:      "Test",
		UnitOfMeasure: "unit",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO items (id, user_id, product_id) VALUES (?, 'user-1', ?)`, itemID, productID); err != nil {
		t.Fatal(err)
	}
	queue := scan.NewQueue(db)
	dir := scan.StockIn
	entry := scan.ScanEntry{
		ID:        "seed-scan-" + productID,
		UserID:    "user-1",
		Barcode:   "000000000000",
		ScannedAt: time.Now(),
		Direction: &dir,
		UnitCount: 1,
		ProductID: &productID,
		Status:    scan.Pending,
	}
	if _, err := queue.CreateScanEntry(ctx, scope, entry); err != nil {
		t.Fatal(err)
	}
	if err := queue.CommitStockIn(ctx, scope, &entry); err != nil {
		t.Fatal(err)
	}
}

func execStartup(t *testing.T, db *sql.DB, q string, args ...any) {
	t.Helper()
	if _, err := db.Exec(q, args...); err != nil {
		t.Fatal(err)
	}
}

func columnExistsStartup(t *testing.T, conn *sql.DB, table, column string) bool {
	t.Helper()
	rows, err := conn.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, typ string
		var notNull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			t.Fatal(err)
		}
		if name == column {
			return true
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return false
}
