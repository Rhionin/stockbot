-- One row per household and provider: when the open cart was first and last
-- sent to, and why the previous cart was restarted. The shopping list reads it
-- to say "new cart" or "open cart"; the export reads last_sent_at for the
-- seven-day backstop.

CREATE TABLE provider_cart_state (
    household_id   TEXT NOT NULL,
    provider_id    TEXT NOT NULL,
    open_since     TEXT,
    last_sent_at   TEXT,
    restart_reason TEXT,
    PRIMARY KEY (household_id, provider_id)
);
