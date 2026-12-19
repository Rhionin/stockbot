-- Group member rows look up items by product and live instances by item. Without
-- these indexes each member scanned item_instances and every household item.

CREATE INDEX items_household_product ON items (household_id, product_id);
CREATE INDEX item_instances_live_item ON item_instances (household_id, item_id) WHERE removed_at IS NULL;
