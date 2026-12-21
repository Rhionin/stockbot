package restock

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"strconv"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// prepare clamps a whole amount above 999 down to 999, then validates.
// Months above 12 and fractional values are still rejected.
func prepare(target Target) (Target, error) {
	if target.Kind == KindAmount && !math.IsNaN(target.Value) && !math.IsInf(target.Value, 0) &&
		target.Value == math.Trunc(target.Value) && target.Value > 999 {
		target.Value = 999
	}
	if err := Validate(target); err != nil {
		return Target{}, err
	}
	return target, nil
}

// Validate rejects a target the screens cannot store.
func Validate(target Target) error {
	if target.Kind != KindMonths && target.Kind != KindAmount {
		return fmt.Errorf("Choose months of supply or a fixed amount.")
	}
	if math.IsNaN(target.Value) || math.IsInf(target.Value, 0) || target.Value < 0 || target.Value > 999 {
		return fmt.Errorf("The target has to be from 0 to 999.")
	}
	if target.Value != math.Trunc(target.Value) {
		return fmt.Errorf("The target has to be a whole number.")
	}
	if target.Kind == KindMonths && target.Value > 12 {
		return fmt.Errorf("Months of supply have to be from 0 to 12.")
	}
	return nil
}

// SetHousehold stores the default target. The older supply_months key is not
// written; migration 019 copied it into these keys once.
func (t *Targets) SetHousehold(ctx context.Context, scope tenant.Scope, target Target) error {
	if err := scope.Require(); err != nil {
		return err
	}
	target, err := prepare(target)
	if err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not save the household default: %w", err)
	}
	defer tx.Rollback()
	if err := putSetting(ctx, scope, tx, "supply_target_kind", string(target.Kind)); err != nil {
		return err
	}
	if err := putSetting(ctx, scope, tx, "supply_target_value", strconv.FormatFloat(target.Value, 'f', -1, 64)); err != nil {
		return err
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not save the household default: %w", err)
	}
	return nil
}

// ItemTarget reads the target stored on the item. Nil means the item does not set one.
func (t *Targets) ItemTarget(ctx context.Context, scope tenant.Scope, itemID string) (*Target, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	var kind string
	var value float64
	err := t.db.QueryRowContext(ctx, `
		SELECT kind, value FROM item_targets WHERE household_id = ? AND item_id = ?`,
		scope.HouseholdID(), itemID).Scan(&kind, &value)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("could not read the restock target: %w", err)
	}
	target := Target{Kind: Kind(kind), Value: value}
	return &target, nil
}

// SetItem stores an item target. Zero means don't restock.
func (t *Targets) SetItem(ctx context.Context, scope tenant.Scope, itemID string, target Target) error {
	if err := scope.Require(); err != nil {
		return err
	}
	target, err := prepare(target)
	if err != nil {
		return err
	}
	if err := ensureItem(ctx, scope, t.db, itemID); err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not save the restock target: %w", err)
	}
	defer tx.Rollback()
	if target.Value > 0 {
		inGroup, err := groupOfItem(ctx, scope, tx, itemID)
		if err != nil {
			return err
		}
		if inGroup != nil {
			return inGroup
		}
	}
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO item_targets (household_id, item_id, kind, value)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (household_id, item_id) DO UPDATE SET kind = excluded.kind, value = excluded.value`,
		scope.HouseholdID(), itemID, string(target.Kind), target.Value); err != nil {
		return fmt.Errorf("could not save the restock target: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not save the restock target: %w", err)
	}
	return nil
}

// ClearItem removes the item target so a broader one applies.
func (t *Targets) ClearItem(ctx context.Context, scope tenant.Scope, itemID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not clear the restock target: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM item_targets WHERE household_id = ? AND item_id = ?`, scope.HouseholdID(), itemID); err != nil {
		return fmt.Errorf("could not clear the restock target: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not clear the restock target: %w", err)
	}
	return nil
}

// ItemIDByProduct is the household item for a product. An empty id means
// the product is not on the household's shelf.
func (t *Targets) ItemIDByProduct(ctx context.Context, scope tenant.Scope, productID string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var id string
	err := t.db.QueryRowContext(ctx, `
		SELECT id FROM items WHERE household_id = ? AND product_id = ?`, scope.HouseholdID(), productID).Scan(&id)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("could not read the restock target: %w", err)
	}
	return id, nil
}

// SetCategoryTarget stores or clears a category target. A nil target clears it.
func (t *Targets) SetCategoryTarget(ctx context.Context, scope tenant.Scope, categoryID string, target *Target) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if err := ensureCategory(ctx, scope, t.db, categoryID); err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not save the category target: %w", err)
	}
	defer tx.Rollback()
	if target == nil {
		if _, err := tx.ExecContext(ctx, `DELETE FROM category_targets WHERE household_id = ? AND category_id = ?`, scope.HouseholdID(), categoryID); err != nil {
			return fmt.Errorf("could not clear the category target: %w", err)
		}
	} else {
		prepared, err := prepare(*target)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `
			INSERT INTO category_targets (household_id, category_id, kind, value)
			VALUES (?, ?, ?, ?)
			ON CONFLICT (household_id, category_id) DO UPDATE SET kind = excluded.kind, value = excluded.value`,
			scope.HouseholdID(), categoryID, string(prepared.Kind), prepared.Value); err != nil {
			return fmt.Errorf("could not save the category target: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not save the category target: %w", err)
	}
	return nil
}

// PreviewCategory shows what setting a category target would change.
func (t *Targets) PreviewCategory(ctx context.Context, scope tenant.Scope, categoryID string, target Target) (Preview, error) {
	if err := scope.Require(); err != nil {
		return Preview{}, err
	}
	target, err := prepare(target)
	if err != nil {
		return Preview{}, err
	}
	name, err := categoryName(ctx, scope, t.db, categoryID)
	if err != nil {
		return Preview{}, err
	}
	snap, err := Load(ctx, scope, t.reader())
	if err != nil {
		return Preview{}, err
	}
	var subjects []Subject
	for _, item := range snap.Items {
		if !hasCategory(item, categoryID) {
			continue
		}
		subjects = append(subjects, Subject{
			ItemID: item.ItemID, Name: item.Name, GroupName: item.GroupName, Unit: item.Unit, Input: item.Input,
		})
	}
	return BuildPreview(name, target, subjects, func(in Input) Input {
		return WithCategoryTarget(in, categoryID, name, target)
	}), nil
}

// PreviewGroup shows what setting a group target would change.
func (t *Targets) PreviewGroup(ctx context.Context, scope tenant.Scope, groupID string, target Target) (Preview, error) {
	if err := scope.Require(); err != nil {
		return Preview{}, err
	}
	target, err := prepare(target)
	if err != nil {
		return Preview{}, err
	}
	var name string
	err = t.db.QueryRowContext(ctx, `SELECT name FROM product_groups WHERE id = ? AND household_id = ?`, groupID, scope.HouseholdID()).Scan(&name)
	if err == sql.ErrNoRows {
		return Preview{}, fmt.Errorf("That group isn't in the household.")
	}
	if err != nil {
		return Preview{}, fmt.Errorf("could not read the group: %w", err)
	}
	snap, err := Load(ctx, scope, t.reader())
	if err != nil {
		return Preview{}, err
	}
	var subjects []Subject
	for _, item := range snap.Items {
		if item.GroupID != groupID {
			continue
		}
		subjects = append(subjects, Subject{
			ItemID: item.ItemID, Name: item.Name, GroupName: name, Unit: item.Unit, Input: item.Input,
		})
	}
	return BuildPreview(name, target, subjects, func(in Input) Input {
		return WithGroupTarget(in, name, target)
	}), nil
}
