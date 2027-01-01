package product

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// CategorySQL is the category one household sees for a product alias.
// The household's own pick wins, even a blank one; otherwise the shared
// catalog category shows. The caller binds household id to the single
// placeholder.
func CategorySQL(alias string) string {
	if alias == "" {
		alias = "p"
	}
	return fmt.Sprintf(
		`COALESCE((SELECT hc.category FROM household_product_categories hc WHERE hc.product_id = %s.id AND hc.household_id = ?), %s.category, '')`,
		alias, alias,
	)
}

// SaveCategory stores the category this household uses for a product.
// The shared products row is not changed, so other households keep theirs.
// Picking the shared category again drops the household's own copy, so later
// catalog updates reach this household too.
func (r *Catalog) SaveCategory(ctx context.Context, scope tenant.Scope, productID, category string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	productID = strings.TrimSpace(productID)
	if productID == "" {
		return fmt.Errorf("a product id is required")
	}
	category = strings.TrimSpace(category)
	var shared string
	err := r.db.QueryRowContext(ctx, `SELECT COALESCE(category, '') FROM products WHERE id = ?`, productID).Scan(&shared)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("could not save the category: product %q not found", productID)
	}
	if err != nil {
		return fmt.Errorf("could not save the category: %w", err)
	}
	if category == strings.TrimSpace(shared) {
		_, err = r.db.ExecContext(ctx, `
			DELETE FROM household_product_categories
			WHERE household_id = ? AND product_id = ?`,
			scope.HouseholdID(), productID)
	} else {
		_, err = r.db.ExecContext(ctx, `
			INSERT INTO household_product_categories (household_id, product_id, category, updated_at)
			VALUES (?, ?, ?, ?)
			ON CONFLICT (household_id, product_id) DO UPDATE SET
				category = excluded.category,
				updated_at = excluded.updated_at`,
			scope.HouseholdID(), productID, category, time.Now().UTC().Format(time.RFC3339))
	}
	if err != nil {
		return fmt.Errorf("could not save the category: %w", err)
	}
	return nil
}

func (r *Catalog) overrideCategory(ctx context.Context, scope tenant.Scope, productID string) (string, bool, error) {
	var category string
	err := r.db.QueryRowContext(ctx, `
		SELECT category FROM household_product_categories
		WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), productID).Scan(&category)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("could not read the product category: %w", err)
	}
	return category, true, nil
}

// overrideCategories returns this household's own product categories by product id.
func (r *Catalog) overrideCategories(ctx context.Context, scope tenant.Scope) (map[string]string, error) {
	rows, err := r.reader().QueryContext(ctx, `
		SELECT product_id, category FROM household_product_categories
		WHERE household_id = ?`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read the product categories: %w", err)
	}
	defer rows.Close()
	categories := map[string]string{}
	for rows.Next() {
		var id, category string
		if err := rows.Scan(&id, &category); err != nil {
			return nil, fmt.Errorf("could not read the product categories: %w", err)
		}
		categories[id] = category
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read the product categories: %w", err)
	}
	return categories, nil
}
