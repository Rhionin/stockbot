-- Where-to-buy tags on a whole group, so one tag covers every product in it.
CREATE TABLE IF NOT EXISTS group_stores (
    household_id    TEXT NOT NULL,
    group_id        TEXT NOT NULL,
    store_id        TEXT NOT NULL,
    set_by_user_id  TEXT NOT NULL,
    set_at          TEXT NOT NULL,
    PRIMARY KEY (household_id, group_id, store_id)
);
CREATE INDEX IF NOT EXISTS idx_group_stores_store ON group_stores (household_id, store_id);
