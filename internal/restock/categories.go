package restock

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

// CreateCategory adds a household category.
func (t *Targets) CreateCategory(ctx context.Context, scope tenant.Scope, name string) (CategorySummary, error) {
	if err := scope.Require(); err != nil {
		return CategorySummary{}, err
	}
	return createCategory(ctx, scope, t.db, name)
}

func createCategory(ctx context.Context, scope tenant.Scope, q Queryer, name string) (CategorySummary, error) {
	key, err := nameKey(name)
	if err != nil {
		return CategorySummary{}, err
	}
	id := uuid.NewString()
	_, err = q.ExecContext(ctx, `
		INSERT INTO categories (id, household_id, name, name_key) VALUES (?, ?, ?, ?)`,
		id, scope.HouseholdID(), strings.TrimSpace(name), key)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return CategorySummary{}, fmt.Errorf("A category named %s already exists.", strings.TrimSpace(name))
		}
		return CategorySummary{}, fmt.Errorf("could not add the category: %w", err)
	}
	return CategorySummary{ID: id, Name: strings.TrimSpace(name), SourceLabel: "Household default", ValueLabel: "3 months"}, nil
}

// RenameCategory changes a category's name.
func (t *Targets) RenameCategory(ctx context.Context, scope tenant.Scope, id, name string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	key, err := nameKey(name)
	if err != nil {
		return err
	}
	result, err := t.db.ExecContext(ctx, `
		UPDATE categories SET name = ?, name_key = ? WHERE id = ? AND household_id = ?`,
		strings.TrimSpace(name), key, id, scope.HouseholdID())
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return fmt.Errorf("A category named %s already exists.", strings.TrimSpace(name))
		}
		return fmt.Errorf("could not rename the category: %w", err)
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		return fmt.Errorf("That category isn't in the household.")
	}
	return nil
}

// DeleteCategory removes a category and its memberships.
func (t *Targets) DeleteCategory(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if err := ensureCategory(ctx, scope, t.db, id); err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not delete the category: %w", err)
	}
	defer tx.Rollback()
	for _, query := range []string{
		`DELETE FROM item_categories WHERE household_id = ? AND category_id = ?`,
		`DELETE FROM category_targets WHERE household_id = ? AND category_id = ?`,
		`DELETE FROM categories WHERE household_id = ? AND id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, query, scope.HouseholdID(), id); err != nil {
			return fmt.Errorf("could not delete the category: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	return tx.Commit()
}

// MergeCategory moves memberships into another category and deletes the source.
func (t *Targets) MergeCategory(ctx context.Context, scope tenant.Scope, id, intoID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if id == intoID {
		return fmt.Errorf("Choose a different category to merge into.")
	}
	if err := ensureCategory(ctx, scope, t.db, id); err != nil {
		return err
	}
	if err := ensureCategory(ctx, scope, t.db, intoID); err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `
		SELECT item_id, source, confirmed_at, removed_at FROM item_categories
		WHERE household_id = ? AND category_id = ?`, scope.HouseholdID(), id)
	if err != nil {
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	type row struct {
		item, source       string
		confirmed, removed sql.NullTime
	}
	var moved []row
	for rows.Next() {
		var item row
		if err := rows.Scan(&item.item, &item.source, &item.confirmed, &item.removed); err != nil {
			rows.Close()
			return fmt.Errorf("could not merge the categories: %w", err)
		}
		moved = append(moved, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	rows.Close()
	// An item still in the source category stays in the merged one, even when
	// the destination only holds its earlier removal.
	for _, item := range moved {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO item_categories (household_id, item_id, category_id, source, confirmed_at, removed_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT (household_id, item_id, category_id) DO UPDATE SET
				source = excluded.source,
				confirmed_at = excluded.confirmed_at,
				removed_at = NULL
			WHERE excluded.removed_at IS NULL AND item_categories.removed_at IS NOT NULL`,
			scope.HouseholdID(), item.item, intoID, item.source, nullableTime(item.confirmed), nullableTime(item.removed))
		if err != nil {
			return fmt.Errorf("could not merge the categories: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM item_categories WHERE household_id = ? AND category_id = ?`, scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM category_targets WHERE household_id = ? AND category_id = ?`, scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM categories WHERE household_id = ? AND id = ?`, scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not merge the categories: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	return tx.Commit()
}

// AddItemCategory puts an item in a category and keeps that choice.
func (t *Targets) AddItemCategory(ctx context.Context, scope tenant.Scope, itemID, categoryID string) error {
	return setMembership(ctx, scope, t.db, itemID, categoryID, "user", false)
}

// RemoveItemCategory sticks a removal so a later refresh does not put it back.
func (t *Targets) RemoveItemCategory(ctx context.Context, scope tenant.Scope, itemID, categoryID string) error {
	return setMembership(ctx, scope, t.db, itemID, categoryID, "user", true)
}

func setMembership(ctx context.Context, scope tenant.Scope, q Queryer, itemID, categoryID, source string, removed bool) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if err := ensureItem(ctx, scope, q, itemID); err != nil {
		return err
	}
	if err := ensureCategory(ctx, scope, q, categoryID); err != nil {
		return err
	}
	var removedAt any
	if removed {
		removedAt = time.Now().UTC()
	}
	_, err := q.ExecContext(ctx, `
		INSERT INTO item_categories (household_id, item_id, category_id, source, confirmed_at, removed_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (household_id, item_id, category_id) DO UPDATE SET
			source = excluded.source,
			confirmed_at = excluded.confirmed_at,
			removed_at = excluded.removed_at`,
		scope.HouseholdID(), itemID, categoryID, source, time.Now().UTC(), removedAt)
	if err != nil {
		return fmt.Errorf("could not update the category: %w", err)
	}
	return nil
}
