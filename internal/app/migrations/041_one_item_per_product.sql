-- #1209: one items row per (household_id, product_id).
-- Run by applyOneItemPerProduct in one transaction with its schema_migrations
-- row and a before/after check of stock and history; any failure rolls back.
-- The migration_backup_dedup_* tables are the row-level undo: each holds the
-- rows as they were before this migration touched them.
--
-- The kept row of a duplicated product is the one on the shelf before a hidden
-- one, then the one with the most stock moves, then the oldest, then the lowest id.

CREATE TABLE migration_backup_dedup_items AS
WITH ranked AS (
    SELECT i.*,
           ROW_NUMBER() OVER (
               PARTITION BY i.household_id, i.product_id
               ORDER BY i.shelved ASC,
                        (SELECT COUNT(*) FROM stock_moves m WHERE m.item_id = i.id) DESC,
                        i.created_at ASC, i.id ASC) AS rn,
           COUNT(*) OVER (PARTITION BY i.household_id, i.product_id) AS n
    FROM items i
)
SELECT r.id, r.user_id, r.product_id, r.target_quantity, r.created_at,
       r.replenishment_mode, r.shelved, r.household_id, r.actor_user_id,
       r.device_id, r.client_scan_id, r.rn,
       (SELECT k.id FROM ranked k
         WHERE k.household_id = r.household_id AND k.product_id = r.product_id AND k.rn = 1) AS kept_id
FROM ranked r WHERE r.n > 1;

CREATE TABLE migration_backup_dedup_item_instances AS
    SELECT * FROM item_instances WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_consumption_events AS
    SELECT * FROM consumption_events WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_stock_moves AS
    SELECT * FROM stock_moves WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_shopping_list_items AS
    SELECT * FROM shopping_list_items WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_entry_adjustments AS
    SELECT * FROM shopping_list_entry_adjustments WHERE entry_id IN
        (SELECT id FROM migration_backup_dedup_shopping_list_items);
CREATE TABLE migration_backup_dedup_item_targets AS
    SELECT * FROM item_targets WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_item_deals AS
    SELECT * FROM item_deals WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_cart_line_results AS
    SELECT * FROM cart_line_results WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_staged_cart_skips AS
    SELECT * FROM staged_cart_skips WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_fulfillment_ledger AS
    SELECT * FROM fulfillment_ledger WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_brand_preferences AS
    SELECT * FROM brand_preferences WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_item_categories AS
    SELECT * FROM item_categories WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);
CREATE TABLE migration_backup_dedup_category_dismissals AS
    SELECT * FROM category_suggestion_dismissals WHERE item_id IN (SELECT id FROM migration_backup_dedup_items);

-- Stock and history move onto the kept row.
UPDATE item_instances SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = item_instances.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
UPDATE consumption_events SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = consumption_events.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
UPDATE stock_moves SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = stock_moves.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
UPDATE brand_preferences SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = brand_preferences.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

-- List lines: bought and unbought lines move to the kept row. Unbought lines
-- the app keeps apart (different source, group or store) stay apart; lines
-- with the same source, group and store become one line with the larger quantity.
UPDATE shopping_list_items SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = shopping_list_items.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

CREATE TABLE migration_backup_dedup_list_merge AS
SELECT l.id AS line_id, k.id AS keeper_id
FROM shopping_list_items l
JOIN shopping_list_items k
  ON k.household_id = l.household_id AND k.item_id = l.item_id AND k.source = l.source
 AND COALESCE(k.group_id, '') = COALESCE(l.group_id, '')
 AND COALESCE(k.run_store_id, '') = COALESCE(l.run_store_id, '')
 AND k.purchased_at IS NULL
WHERE l.purchased_at IS NULL AND l.id != k.id
  AND l.item_id IN (SELECT kept_id FROM migration_backup_dedup_items)
  AND k.rowid = (SELECT MIN(x.rowid) FROM shopping_list_items x
                  WHERE x.household_id = l.household_id AND x.item_id = l.item_id AND x.source = l.source
                    AND COALESCE(x.group_id, '') = COALESCE(l.group_id, '')
                    AND COALESCE(x.run_store_id, '') = COALESCE(l.run_store_id, '')
                    AND x.purchased_at IS NULL);

UPDATE shopping_list_items
   SET quantity = MAX(quantity, (SELECT MAX(l.quantity) FROM shopping_list_items l
                                  JOIN migration_backup_dedup_list_merge m ON m.line_id = l.id
                                 WHERE m.keeper_id = shopping_list_items.id))
 WHERE id IN (SELECT keeper_id FROM migration_backup_dedup_list_merge);
UPDATE OR IGNORE shopping_list_entry_adjustments
   SET entry_id = (SELECT m.keeper_id FROM migration_backup_dedup_list_merge m WHERE m.line_id = shopping_list_entry_adjustments.entry_id)
 WHERE entry_id IN (SELECT line_id FROM migration_backup_dedup_list_merge);
DELETE FROM shopping_list_entry_adjustments WHERE entry_id IN (SELECT line_id FROM migration_backup_dedup_list_merge);
UPDATE cart_line_results
   SET entry_id = (SELECT m.keeper_id FROM migration_backup_dedup_list_merge m WHERE m.line_id = cart_line_results.entry_id)
 WHERE entry_id IN (SELECT line_id FROM migration_backup_dedup_list_merge);
DELETE FROM shopping_list_items WHERE id IN (SELECT line_id FROM migration_backup_dedup_list_merge);

-- One value per item: the kept row's value wins; a duplicate's value moves
-- over only where the kept row has none (the primary key makes OR IGNORE skip
-- a clash). Categories combine the same way.
UPDATE OR IGNORE item_targets SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = item_targets.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM item_targets WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE item_deals SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = item_deals.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM item_deals WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE cart_line_results SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = cart_line_results.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM cart_line_results WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE staged_cart_skips SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = staged_cart_skips.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM staged_cart_skips WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE fulfillment_ledger SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = fulfillment_ledger.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM fulfillment_ledger WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE item_categories SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = item_categories.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM item_categories WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

UPDATE OR IGNORE category_suggestion_dismissals SET item_id = (SELECT d.kept_id FROM migration_backup_dedup_items d WHERE d.id = category_suggestion_dismissals.item_id)
 WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);
DELETE FROM category_suggestion_dismissals WHERE item_id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

-- Item-level settings: the kept row's value, else the first duplicate's (by rank).
UPDATE items
   SET target_quantity = (SELECT l.target_quantity FROM migration_backup_dedup_items l
                           WHERE l.kept_id = items.id AND l.id != l.kept_id AND l.target_quantity IS NOT NULL
                           ORDER BY l.rn LIMIT 1)
 WHERE target_quantity IS NULL AND id IN (SELECT kept_id FROM migration_backup_dedup_items);
UPDATE items
   SET replenishment_mode = COALESCE((SELECT l.replenishment_mode FROM migration_backup_dedup_items l
                           WHERE l.kept_id = items.id AND l.id != l.kept_id AND l.replenishment_mode != 'target'
                           ORDER BY l.rn LIMIT 1), replenishment_mode)
 WHERE replenishment_mode = 'target' AND id IN (SELECT kept_id FROM migration_backup_dedup_items);

DELETE FROM items WHERE id IN (SELECT id FROM migration_backup_dedup_items WHERE id != kept_id);

DROP INDEX items_household_product;
CREATE UNIQUE INDEX items_household_product ON items (household_id, product_id);
