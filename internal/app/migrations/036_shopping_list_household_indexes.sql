-- The shopping list and restock reads filter by household. Without these
-- indexes each GET scanned every household's list rows and deals.

CREATE INDEX shopping_list_items_household ON shopping_list_items (household_id, purchased_at);
CREATE INDEX item_deals_household ON item_deals (household_id);
