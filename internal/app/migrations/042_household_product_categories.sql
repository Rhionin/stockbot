-- A household's own category for a product, beside the shared catalog.
-- Additive only: products.category stays as the shared default, so every
-- household keeps seeing today's category until it picks its own.
-- Unit and size stay shared product facts on products.

CREATE TABLE IF NOT EXISTS household_product_categories (
    household_id TEXT NOT NULL,
    product_id   TEXT NOT NULL,
    category     TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    PRIMARY KEY (household_id, product_id)
);
