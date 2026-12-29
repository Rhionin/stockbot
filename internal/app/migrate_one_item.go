package app

import (
	"database/sql"
	"fmt"
	"sort"
)

// oneItemMigration merges duplicate items rows and adds the unique index on
// (household_id, product_id). It changes production rows one way, so the
// merge, a before/after check and the schema_migrations row commit together.
const oneItemMigration = "041_one_item_per_product.sql"

// snapshotOneItemDB runs once, immediately before oneItemMigration.
// Tests replace it to simulate a backup that cannot be written.
var snapshotOneItemDB = writePreOneItemBackup

func writePreOneItemBackup(db *sql.DB) error {
	return writeSnapshot(db, snapshotSpec{
		prefix:  "pantry-pre-one-item",
		already: "one item per product backup already exists",
		wrote:   "wrote one item per product backup",
		fail:    "could not back up the pantry before merging duplicate items",
	})
}

// itemChildTables hold an item id. foreign_keys is off, so SQLite would not
// notice a row left pointing at a deleted item.
var itemChildTables = []string{
	"item_instances", "consumption_events", "stock_moves", "shopping_list_items",
	"item_targets", "item_deals", "cart_line_results", "staged_cart_skips",
	"fulfillment_ledger", "brand_preferences", "item_categories",
	"category_suggestion_dismissals",
}

type itemFootprint struct {
	perProduct map[string]string
	orphans    map[string]int
}

func readItemFootprint(tx *sql.Tx) (itemFootprint, error) {
	fp := itemFootprint{perProduct: map[string]string{}, orphans: map[string]int{}}
	rows, err := tx.Query(`
		SELECT i.household_id, i.product_id,
		  (SELECT COUNT(*) FROM item_instances x JOIN items a ON a.id = x.item_id WHERE a.household_id = i.household_id AND a.product_id = i.product_id AND x.removed_at IS NULL),
		  (SELECT COUNT(*) FROM item_instances x JOIN items a ON a.id = x.item_id WHERE a.household_id = i.household_id AND a.product_id = i.product_id),
		  (SELECT COUNT(*) FROM stock_moves x JOIN items a ON a.id = x.item_id WHERE a.household_id = i.household_id AND a.product_id = i.product_id),
		  (SELECT COUNT(*) FROM consumption_events x JOIN items a ON a.id = x.item_id WHERE a.household_id = i.household_id AND a.product_id = i.product_id)
		FROM items i GROUP BY i.household_id, i.product_id`)
	if err != nil {
		return fp, err
	}
	defer rows.Close()
	for rows.Next() {
		var h, p string
		var live, inst, moves, cons int
		if err := rows.Scan(&h, &p, &live, &inst, &moves, &cons); err != nil {
			return fp, err
		}
		fp.perProduct[h+"|"+p] = fmt.Sprintf("live=%d instances=%d moves=%d consumed=%d", live, inst, moves, cons)
	}
	if err := rows.Err(); err != nil {
		return fp, err
	}
	for _, table := range itemChildTables {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM ` + table + ` WHERE item_id NOT IN (SELECT id FROM items)`).Scan(&n); err != nil {
			return fp, err
		}
		fp.orphans[table] = n
	}
	return fp, nil
}

func (before itemFootprint) mismatch(after itemFootprint) string {
	keys := make([]string, 0, len(before.perProduct))
	for k := range before.perProduct {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if before.perProduct[k] != after.perProduct[k] {
			return "stock or history totals changed for a product"
		}
	}
	if len(before.perProduct) != len(after.perProduct) {
		return "a product lost its item"
	}
	for table, n := range after.orphans {
		if n != before.orphans[table] {
			return "a record was left pointing at a merged item"
		}
	}
	return ""
}

func applyOneItemPerProduct(db *sql.DB, name, sqlText string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	before, err := readItemFootprint(tx)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(sqlText); err != nil {
		return err
	}
	after, err := readItemFootprint(tx)
	if err != nil {
		return err
	}
	if msg := before.mismatch(after); msg != "" {
		return fmt.Errorf("merging duplicate items was stopped and nothing was changed: %s", msg)
	}
	if _, err := tx.Exec(`INSERT INTO schema_migrations (filename) VALUES (?)`, name); err != nil {
		return err
	}
	return tx.Commit()
}
