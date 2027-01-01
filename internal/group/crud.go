package group

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"

	"github.com/Rhionin/stockbot/internal/householdsettings"
)

// List returns every group, with members. It reads the groups and all their
// members in two queries however many groups there are.
func (g *Groups) List(ctx context.Context, scope tenant.Scope) ([]Group, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := g.reader().QueryContext(ctx, groupSelect+`
		FROM product_groups WHERE household_id = ? ORDER BY name, id`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not load groups: %w", err)
	}
	defer rows.Close()
	out := []Group{}
	for rows.Next() {
		view, err := scanGroup(rows)
		if err != nil {
			return nil, fmt.Errorf("could not load groups: %w", err)
		}
		out = append(out, view)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load groups: %w", err)
	}
	if len(out) == 0 {
		return out, nil
	}
	members, err := loadMembersByGroup(ctx, scope, g.reader())
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Members = members[out[i].ID]
		if out[i].Members == nil {
			out[i].Members = []Member{}
		}
		out[i].describe()
	}
	return out, nil
}

// Get returns one group.
func (g *Groups) Get(ctx context.Context, scope tenant.Scope, id string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	return g.load(ctx, scope, g.db, id)
}

// Create inserts a group. productIDs may be empty.
// A nil target leaves the account window, unless a product already has its own supply setting.
func (g *Groups) Create(ctx context.Context, scope tenant.Scope, name string, productIDs []string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	// BEGIN IMMEDIATE waits out a reserved lock held by someone else.
	// A duplicate name is a conflict the caller can fix, and a reader can
	// see it while that lock is held, so the answer does not have to wait.
	// insertGroup checks again inside the write transaction.
	if err := g.preflightName(ctx, scope, name); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the group: %w", err)
	}
	defer tx.Rollback()
	id, err := createInTx(ctx, scope, tx, name, productIDs, target)
	if err != nil {
		return Group{}, err
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// Rename changes the group's name.
func (g *Groups) Rename(ctx context.Context, scope tenant.Scope, id, name string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	key, err := nameKey(name)
	if err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, err
	}
	if err := ensureNameFree(ctx, scope, tx, key, id); err != nil {
		return Group{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE product_groups SET name = ?, name_key = ? WHERE id = ? AND household_id = ?`, strings.TrimSpace(name), key, id, scope.HouseholdID()); err != nil {
		if taken := nameConflict(err); taken != nil {
			return Group{}, taken
		}
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// Delete removes a group and its members.
func (g *Groups) Delete(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM group_stores WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	return nil
}

// AddMembers puts products in the group.
// fromGroupID moves them out of that group. Without it, a product already in a group is refused.
func (g *Groups) AddMembers(ctx context.Context, scope tenant.Scope, id string, productIDs []string, fromGroupID string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	ids := dedupe(productIDs)
	if len(ids) == 0 {
		return Group{}, invalid("Pick at least one product.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, err
	}
	if err := addMembersInTx(ctx, scope, tx, id, ids, fromGroupID, target); err != nil {
		return Group{}, err
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// RemoveMember takes one product out. The last member deletes the group.
// Removing the pinned product clears the pin.
func (g *Groups) RemoveMember(ctx context.Context, scope tenant.Scope, id, productID string) (Group, bool, error) {
	if err := scope.Require(); err != nil {
		return Group{}, false, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, false, err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE group_id = ? AND product_id = ? AND household_id = ?`, id, productID, scope.HouseholdID())
	if err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Group{}, false, missing("That product is not in this group.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET pinned_product_id = NULL, rule_confirmed = 0
		WHERE id = ? AND pinned_product_id = ? AND household_id = ?`, id, productID, scope.HouseholdID()); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	var left int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM product_group_members WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&left); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	if left == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM group_stores WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
			return Group{}, false, fmt.Errorf("could not update the group: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
			return Group{}, false, fmt.Errorf("could not update the group: %w", err)
		}
		if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
			return Group{}, false, fmt.Errorf("could not update the group: %w", err)
		}
		return Group{}, true, nil
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	view, err := g.load(ctx, scope, g.db, id)
	return view, false, err
}

// SetRule saves the rule. A non-empty pin must be a current member.
// A nil pin keeps the pin already stored. confirm records that the sheet was saved.
func (g *Groups) SetRule(ctx context.Context, scope tenant.Scope, id, rule string, pin *string, confirm bool) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if !Valid(rule) {
		return Group{}, invalid("Pick one of the rules.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	defer tx.Rollback()
	view, err := g.load(ctx, scope, tx, id)
	if err != nil {
		return Group{}, err
	}
	next := view.PinnedProductID
	if pin != nil {
		next = *pin
	}
	if next != "" {
		if _, ok := memberByID(view.Members, next); !ok {
			return Group{}, invalid("Star a product that is in this group.")
		}
	}
	confirmed := 0
	if confirm {
		confirmed = 1
	}
	var pinVal any
	if next != "" {
		pinVal = next
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET rule = ?, pinned_product_id = ?, rule_confirmed = ?
		WHERE id = ? AND household_id = ?`, rule, pinVal, confirmed, id, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// SetMemberRestock keeps a product in the group and out of every shopping rule.
// noRestock false puts it back in the rotation. The declaration is an item
// target of 0, the same store every other don't-restock action uses.
func (g *Groups) SetMemberRestock(ctx context.Context, scope tenant.Scope, groupID, productID string, noRestock bool) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ensureGroup(ctx, scope, g.db, groupID); err != nil {
		return Group{}, err
	}
	var exists int
	err := g.db.QueryRowContext(ctx, `
		SELECT 1 FROM product_group_members WHERE group_id = ? AND product_id = ? AND household_id = ?`, groupID, productID, scope.HouseholdID()).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return Group{}, missing("That product is not in this group.")
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	itemID, err := ensureHouseholdItem(ctx, scope, tx, productID)
	if err != nil {
		return Group{}, err
	}
	if noRestock {
		_, err = tx.ExecContext(ctx, `
			INSERT INTO item_targets (household_id, item_id, kind, value)
			VALUES (?, ?, 'months', 0)
			ON CONFLICT (household_id, item_id) DO UPDATE SET kind = 'months', value = 0`,
			scope.HouseholdID(), itemID)
	} else {
		_, err = tx.ExecContext(ctx, `
			DELETE FROM item_targets WHERE household_id = ? AND item_id = ? AND value = 0`,
			scope.HouseholdID(), itemID)
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	return g.load(ctx, scope, g.db, groupID)
}

func ensureHouseholdItem(ctx context.Context, scope tenant.Scope, q querier, productID string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var id string
	err := q.QueryRowContext(ctx, `
		SELECT id FROM items WHERE household_id = ? AND product_id = ?`, scope.HouseholdID(), productID).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("could not update the group: %w", err)
	}
	id = uuid.NewString()
	if err := inventory.InsertItemTx(ctx, q, scope, "", id, productID); err != nil {
		return "", fmt.Errorf("could not update the group: %w", err)
	}
	return id, nil
}

// SetTarget saves the group's target and does not change member supply settings.
func (g *Groups) SetTarget(ctx context.Context, scope tenant.Scope, id string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if target == nil {
		return Group{}, invalid("Choose a window, a quantity, or clearing the target.")
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the target: %w", err)
	}
	defer tx.Rollback()
	view, err := g.load(ctx, scope, tx, id)
	if err != nil {
		return Group{}, err
	}
	if target.ExpectedVersion != "" && target.ExpectedVersion != view.Version {
		return Group{}, conflict("Someone else changed this group's goal. Check it and try again.")
	}
	if err := applyTarget(ctx, scope, tx, id, target); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the target: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// MemberGroupID returns the group a product belongs to.
// An empty id means the product is not in a group.
func (g *Groups) MemberGroupID(ctx context.Context, scope tenant.Scope, productID string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var id string
	err := g.db.QueryRowContext(ctx, `
		SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, productID, scope.HouseholdID()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("could not check the group: %w", err)
	}
	return id, nil
}

// MemberGroup is the id and name of the group a product belongs to, or empty strings.
func (g *Groups) MemberGroup(ctx context.Context, scope tenant.Scope, productID string) (string, string, error) {
	if err := scope.Require(); err != nil {
		return "", "", err
	}
	var id, name string
	err := g.db.QueryRowContext(ctx, `
		SELECT g.id, g.name FROM product_group_members m
		JOIN product_groups g ON g.id = m.group_id AND g.household_id = m.household_id
		WHERE m.product_id = ? AND m.household_id = ?`, productID, scope.HouseholdID()).Scan(&id, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("could not check the group: %w", err)
	}
	return id, name, nil
}

// DefaultRule is this household's rule. A missing setting means same as what ran out.
func (g *Groups) DefaultRule(ctx context.Context, scope tenant.Scope) (Kind, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	return readDefault(ctx, scope, g.db)
}

// SetDefaultRule stores this household's rule.
func (g *Groups) SetDefaultRule(ctx context.Context, scope tenant.Scope, rule string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if !Valid(rule) {
		return invalid("Pick one of the rules.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	defer tx.Rollback()
	if err := householdsettings.Set(ctx, tx, scope, settingRule, rule); err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	return nil
}
