package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/tenant"
)

const carriesState = "carries"

// ProductTags is where one product can be bought: its own tags, its group's
// tags, and the union of both in store order.
type ProductTags struct {
	StoreIDs          []string `json:"storeIds"`
	GroupStoreIDs     []string `json:"groupStoreIds"`
	EffectiveStoreIDs []string `json:"effectiveStoreIds"`
}

// GroupTags is where a whole group can be bought.
type GroupTags struct {
	StoreIDs []string `json:"storeIds"`
}

// EffectiveStoreIDs returns the store ids where a product can be bought: its
// own tags plus the tags of its group, in store order. The shopping list
// reads this to show where each line can be bought.
func (c *Catalog) EffectiveStoreIDs(ctx context.Context, scope tenant.Scope, productID string) ([]string, error) {
	tags, err := c.ProductTags(ctx, scope, productID)
	if err != nil {
		return nil, err
	}
	return tags.EffectiveStoreIDs, nil
}

// ProductTags loads the own, group and effective tags for a product.
func (c *Catalog) ProductTags(ctx context.Context, scope tenant.Scope, productID string) (ProductTags, error) {
	if err := scope.Require(); err != nil {
		return ProductTags{}, err
	}
	if err := c.requireProduct(ctx, c.db, productID); err != nil {
		return ProductTags{}, err
	}
	return c.loadProductTags(ctx, c.db, scope, productID)
}

// SetProductStores replaces a product's own where-to-buy tags.
func (c *Catalog) SetProductStores(ctx context.Context, scope tenant.Scope, actorID, productID string, storeIDs []string) (ProductTags, error) {
	if err := scope.Require(); err != nil {
		return ProductTags{}, err
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return ProductTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	defer tx.Rollback()
	if err := c.requireProduct(ctx, tx, productID); err != nil {
		return ProductTags{}, err
	}
	ids, err := c.validateStoreIDs(ctx, tx, scope, storeIDs)
	if err != nil {
		return ProductTags{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM product_stores WHERE household_id = ? AND product_id = ? AND state = ?`,
		scope.HouseholdID(), productID, carriesState); err != nil {
		return ProductTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	when := c.now()
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO product_stores (household_id, product_id, store_id, state, is_usual, set_by_user_id, set_at)
			VALUES (?, ?, ?, ?, 0, ?, ?)
			ON CONFLICT (household_id, product_id, store_id) DO UPDATE SET
				state = excluded.state, is_usual = 0, set_by_user_id = excluded.set_by_user_id, set_at = excluded.set_at`,
			scope.HouseholdID(), productID, id, carriesState, actorID, when); err != nil {
			return ProductTags{}, fmt.Errorf("could not save where to buy: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return ProductTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	out, err := c.loadProductTags(ctx, tx, scope, productID)
	if err != nil {
		return ProductTags{}, err
	}
	if err := tx.Commit(); err != nil {
		return ProductTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	return out, nil
}

// GroupTags loads a group's where-to-buy tags.
func (c *Catalog) GroupTags(ctx context.Context, scope tenant.Scope, groupID string) (GroupTags, error) {
	if err := scope.Require(); err != nil {
		return GroupTags{}, err
	}
	if err := c.requireGroup(ctx, c.db, scope, groupID); err != nil {
		return GroupTags{}, err
	}
	ids, err := c.groupStoreIDs(ctx, c.db, scope, groupID)
	if err != nil {
		return GroupTags{}, err
	}
	return GroupTags{StoreIDs: ids}, nil
}

// SetGroupStores replaces a group's where-to-buy tags.
func (c *Catalog) SetGroupStores(ctx context.Context, scope tenant.Scope, actorID, groupID string, storeIDs []string) (GroupTags, error) {
	if err := scope.Require(); err != nil {
		return GroupTags{}, err
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return GroupTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	defer tx.Rollback()
	if err := c.requireGroup(ctx, tx, scope, groupID); err != nil {
		return GroupTags{}, err
	}
	ids, err := c.validateStoreIDs(ctx, tx, scope, storeIDs)
	if err != nil {
		return GroupTags{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM group_stores WHERE household_id = ? AND group_id = ?`,
		scope.HouseholdID(), groupID); err != nil {
		return GroupTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	when := c.now()
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO group_stores (household_id, group_id, store_id, set_by_user_id, set_at)
			VALUES (?, ?, ?, ?, ?)`,
			scope.HouseholdID(), groupID, id, actorID, when); err != nil {
			return GroupTags{}, fmt.Errorf("could not save where to buy: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return GroupTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	out, err := c.groupStoreIDs(ctx, tx, scope, groupID)
	if err != nil {
		return GroupTags{}, err
	}
	if err := tx.Commit(); err != nil {
		return GroupTags{}, fmt.Errorf("could not save where to buy: %w", err)
	}
	return GroupTags{StoreIDs: out}, nil
}

type rowQuerier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (c *Catalog) requireProduct(ctx context.Context, q rowQuerier, productID string) error {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM products WHERE id = ?`, productID).Scan(&one)
	if err == sql.ErrNoRows {
		return notFound()
	}
	if err != nil {
		return fmt.Errorf("could not load where to buy: %w", err)
	}
	return nil
}

func (c *Catalog) requireGroup(ctx context.Context, q rowQuerier, scope tenant.Scope, groupID string) error {
	var one int
	err := q.QueryRowContext(ctx, `
		SELECT 1 FROM product_groups WHERE id = ? AND household_id = ?`,
		groupID, scope.HouseholdID()).Scan(&one)
	if err == sql.ErrNoRows {
		return notFound()
	}
	if err != nil {
		return fmt.Errorf("could not load where to buy: %w", err)
	}
	return nil
}

// validateStoreIDs refuses ids that are blank, repeated or not this
// household's, and returns the rest unchanged.
func (c *Catalog) validateStoreIDs(ctx context.Context, q rowQuerier, scope tenant.Scope, storeIDs []string) ([]string, error) {
	existing, err := c.loadStoreIDsTx(ctx, q, scope)
	if err != nil {
		return nil, err
	}
	known := make(map[string]struct{}, len(existing))
	for _, id := range existing {
		known[id] = struct{}{}
	}
	seen := map[string]struct{}{}
	out := make([]string, 0, len(storeIDs))
	for _, raw := range storeIDs {
		id := strings.TrimSpace(raw)
		if id == "" {
			return nil, invalid("Check what you entered and try again.", "storeIds")
		}
		if _, dup := seen[id]; dup {
			return nil, invalid("Check what you entered and try again.", "storeIds")
		}
		if _, ok := known[id]; !ok {
			return nil, notFound()
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func (c *Catalog) loadProductTags(ctx context.Context, q rowQuerier, scope tenant.Scope, productID string) (ProductTags, error) {
	own, err := c.queryIDs(ctx, q, `
		SELECT s.id FROM product_stores ps
		JOIN stores s ON s.id = ps.store_id AND s.household_id = ps.household_id
		WHERE ps.household_id = ? AND ps.product_id = ? AND ps.state = ?
		ORDER BY s.position`, scope.HouseholdID(), productID, carriesState)
	if err != nil {
		return ProductTags{}, err
	}
	fromGroup, err := c.queryIDs(ctx, q, `
		SELECT s.id FROM product_group_members m
		JOIN group_stores gs ON gs.household_id = m.household_id AND gs.group_id = m.group_id
		JOIN stores s ON s.id = gs.store_id AND s.household_id = gs.household_id
		WHERE m.household_id = ? AND m.product_id = ?
		ORDER BY s.position`, scope.HouseholdID(), productID)
	if err != nil {
		return ProductTags{}, err
	}
	effective, err := c.queryIDs(ctx, q, `
		SELECT id FROM stores WHERE household_id = ? AND (
			id IN (SELECT store_id FROM product_stores
				WHERE household_id = ? AND product_id = ? AND state = ?)
			OR id IN (SELECT gs.store_id FROM product_group_members m
				JOIN group_stores gs ON gs.household_id = m.household_id AND gs.group_id = m.group_id
				WHERE m.household_id = ? AND m.product_id = ?))
		ORDER BY position`,
		scope.HouseholdID(), scope.HouseholdID(), productID, carriesState, scope.HouseholdID(), productID)
	if err != nil {
		return ProductTags{}, err
	}
	return ProductTags{StoreIDs: own, GroupStoreIDs: fromGroup, EffectiveStoreIDs: effective}, nil
}

func (c *Catalog) groupStoreIDs(ctx context.Context, q rowQuerier, scope tenant.Scope, groupID string) ([]string, error) {
	return c.queryIDs(ctx, q, `
		SELECT s.id FROM group_stores gs
		JOIN stores s ON s.id = gs.store_id AND s.household_id = gs.household_id
		WHERE gs.household_id = ? AND gs.group_id = ?
		ORDER BY s.position`, scope.HouseholdID(), groupID)
}

func (c *Catalog) queryIDs(ctx context.Context, q rowQuerier, query string, args ...any) ([]string, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("could not load where to buy: %w", err)
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("could not load where to buy: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load where to buy: %w", err)
	}
	return ids, nil
}
