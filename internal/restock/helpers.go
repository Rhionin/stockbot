package restock

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func groupTarget(goalItems, window sql.NullInt64, quantity sql.NullFloat64, dimension string) Target {
	if goalItems.Valid {
		return Target{Kind: KindItems, Value: float64(goalItems.Int64)}
	}
	if window.Valid {
		return Target{Kind: KindMonths, Value: float64(window.Int64)}
	}
	if quantity.Valid {
		if ounces, _, ok := product.DisplayNetSize(quantity.Float64, dimension); ok {
			return Target{Kind: KindAmount, Value: ounces}
		}
		return Target{Kind: KindAmount, Value: quantity.Float64}
	}
	return Target{}
}

func unitForAmount(unit string, res Resolution) string {
	if res.Level == LevelItem && res.Target.Kind == KindAmount && res.Target.Value > 0 {
		if res.Target.Value == 1 {
			return "item"
		}
		return "items"
	}
	return ""
}

func hasCategory(item ItemView, id string) bool {
	for _, category := range item.Categories {
		if category.ID == id {
			return true
		}
	}
	return false
}

func ensureItem(ctx context.Context, scope tenant.Scope, q Queryer, itemID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var id string
	err := q.QueryRowContext(ctx, `SELECT id FROM items WHERE id = ? AND household_id = ?`, itemID, scope.HouseholdID()).Scan(&id)
	if err == sql.ErrNoRows {
		return fmt.Errorf("That item isn't in the household.")
	}
	if err != nil {
		return fmt.Errorf("could not read the item: %w", err)
	}
	return nil
}

func ensureCategory(ctx context.Context, scope tenant.Scope, q Queryer, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var name string
	err := q.QueryRowContext(ctx, `SELECT name FROM categories WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&name)
	if err == sql.ErrNoRows {
		return fmt.Errorf("That category isn't in the household.")
	}
	if err != nil {
		return fmt.Errorf("could not read the category: %w", err)
	}
	return nil
}

func categoryName(ctx context.Context, scope tenant.Scope, q Queryer, id string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var name string
	err := q.QueryRowContext(ctx, `SELECT name FROM categories WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&name)
	if err == sql.ErrNoRows {
		return "", fmt.Errorf("That category isn't in the household.")
	}
	if err != nil {
		return "", fmt.Errorf("could not read the category: %w", err)
	}
	return name, nil
}

// DeleteItem removes an item and its restock target in one transaction.
// The database trigger that used to do this is gone.
func DeleteItem(ctx context.Context, scope tenant.Scope, db *sql.DB, itemID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not delete the item: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM item_targets WHERE household_id = ? AND item_id = ?`, scope.HouseholdID(), itemID); err != nil {
		return fmt.Errorf("could not delete the item: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE household_id = ? AND id = ?`, scope.HouseholdID(), itemID); err != nil {
		return fmt.Errorf("could not delete the item: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return fmt.Errorf("could not delete the item: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not delete the item: %w", err)
	}
	return nil
}

func nameKey(name string) (string, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return "", fmt.Errorf("The category needs a name.")
	}
	return key, nil
}

func nullableTime(value sql.NullTime) any {
	if !value.Valid {
		return nil
	}
	return value.Time
}

func decodeTags(raw string) []string {
	if raw == "" {
		return nil
	}
	var tags []string
	if err := json.Unmarshal([]byte(raw), &tags); err != nil {
		return nil
	}
	return tags
}

func parseNumber(raw string, fallback float64) float64 {
	n, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return fallback
	}
	return n
}
