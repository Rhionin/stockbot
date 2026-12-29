package group

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/sqlx"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

func createInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, name string, productIDs []string, target *TargetInput) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	rule, err := readDefault(ctx, scope, tx)
	if err != nil {
		return "", err
	}
	return insertGroup(ctx, scope, tx, name, string(rule), "", dedupe(productIDs), target)
}

func insertGroup(ctx context.Context, scope tenant.Scope, tx *sql.Tx, name, rule, pin string, productIDs []string, target *TargetInput) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	key, err := nameKey(name)
	if err != nil {
		return "", err
	}
	if !Valid(rule) {
		return "", invalid("Pick one of the rules.")
	}
	if err := ensureNameFree(ctx, scope, tx, key, ""); err != nil {
		return "", err
	}
	ids := dedupe(productIDs)
	if err := ensureProducts(ctx, tx, ids); err != nil {
		return "", err
	}
	if err := ensureJoinable(ctx, scope, tx, ids, "", ""); err != nil {
		return "", err
	}
	if err := requireTargetOrNone(ctx, scope, tx, ids, ids, target); err != nil {
		return "", err
	}
	id := uuid.NewString()
	var pinVal any
	if pin != "" {
		pinVal = pin
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, pinned_product_id)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		id, scope.HouseholdID(), scope.HouseholdID(), strings.TrimSpace(name), key, rule, pinVal); err != nil {
		if taken := nameConflict(err); taken != nil {
			return "", taken
		}
		return "", fmt.Errorf("could not save the group: %w", err)
	}
	for _, productID := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, id); err != nil {
			return "", fmt.Errorf("could not save the group: %w", err)
		}
	}
	if target != nil {
		if err := applyTarget(ctx, scope, tx, id, target); err != nil {
			return "", err
		}
		if err := deleteOverrides(ctx, scope, tx, ids); err != nil {
			return "", err
		}
	}
	return id, nil
}

func addMembersInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, groupID string, productIDs []string, fromGroupID string, target *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	ids := dedupe(productIDs)
	if err := ensureProducts(ctx, tx, ids); err != nil {
		return err
	}
	joining, err := classifyJoining(ctx, scope, tx, groupID, ids, fromGroupID)
	if err != nil {
		return err
	}
	current, err := memberIDsOf(ctx, scope, tx, groupID)
	if err != nil {
		return err
	}
	if err := requireTargetOrNone(ctx, scope, tx, joining, dedupe(append(current, joining...)), target); err != nil {
		return err
	}
	for _, productID := range joining {
		if err := moveMember(ctx, scope, tx, groupID, productID, fromGroupID); err != nil {
			return err
		}
	}
	if target != nil {
		if err := applyTarget(ctx, scope, tx, groupID, target); err != nil {
			return err
		}
		if err := deleteOverrides(ctx, scope, tx, joining); err != nil {
			return err
		}
	}
	return nil
}

func moveMember(ctx context.Context, scope tenant.Scope, tx *sql.Tx, dest, productID, fromGroupID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var current sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, productID, scope.HouseholdID()).Scan(&current)
	if errors.Is(err, sql.ErrNoRows) {
		if fromGroupID != "" {
			return invalid("That product is not in the group you named.")
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, dest); err != nil {
			return fmt.Errorf("could not update the group: %w", err)
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if current.String == dest {
		return nil
	}
	if fromGroupID == "" || current.String != fromGroupID {
		return conflict("That product is already in another group.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET pinned_product_id = NULL, rule_confirmed = 0
		WHERE id = ? AND pinned_product_id = ? AND household_id = ?`, fromGroupID, productID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE product_id = ? AND group_id = ? AND household_id = ?`, productID, fromGroupID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, dest); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	var left int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM product_group_members WHERE group_id = ? AND household_id = ?`, fromGroupID, scope.HouseholdID()).Scan(&left); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if left == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM group_stores WHERE group_id = ? AND household_id = ?`, fromGroupID, scope.HouseholdID()); err != nil {
			return fmt.Errorf("could not update the group: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, fromGroupID, scope.HouseholdID()); err != nil {
			return fmt.Errorf("could not update the group: %w", err)
		}
	}
	return nil
}

func classifyJoining(ctx context.Context, scope tenant.Scope, tx *sql.Tx, dest string, ids []string, fromGroupID string) ([]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if fromGroupID != "" {
		if err := ensureGroup(ctx, scope, tx, fromGroupID); err != nil {
			return nil, err
		}
	}
	var joining []string
	for _, id := range ids {
		var current sql.NullString
		err := tx.QueryRowContext(ctx, `SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			if fromGroupID != "" {
				return nil, invalid("That product is not in the group you named.")
			}
			joining = append(joining, id)
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("could not update the group: %w", err)
		}
		if current.String == dest {
			continue
		}
		if fromGroupID == "" || current.String != fromGroupID {
			return nil, conflict("That product is already in another group.")
		}
		joining = append(joining, id)
	}
	return joining, nil
}

func ensureJoinable(ctx context.Context, scope tenant.Scope, tx *sql.Tx, ids []string, dest, fromGroupID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := classifyJoining(ctx, scope, tx, dest, ids, fromGroupID)
	return err
}

// requireTargetOrNone asks for a goal when a joining product has its own
// target. The amount offer is judged on combined, the full set the goal covers.
func requireTargetOrNone(ctx context.Context, scope tenant.Scope, q querier, joining, combined []string, target *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if target != nil || len(joining) == 0 {
		return nil
	}
	notices, err := overrideNotices(ctx, scope, q, joining)
	if err != nil {
		return err
	}
	if len(notices) == 0 {
		return nil
	}
	members, err := productMembers(ctx, scope, q, combined)
	if err != nil {
		return err
	}
	available, dim, _ := AmountAvailability(members)
	join := &JoinAmount{Available: available}
	if available {
		join.Unit = strPtr(unitFor(dim))
	}
	return &Error{Code: codeTarget, Msg: targetRequiredMessage, Members: notices, Joining: join}
}

// productMembers reads the sizes, stock and don't-restock flag of products
// that are not in a group yet, so a join can say whether a total adds up.
func productMembers(ctx context.Context, scope tenant.Scope, q querier, ids []string) ([]Member, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	args := []any{household, household, household, household, household}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := q.QueryContext(ctx, `
		SELECT p.id, `+product.DisplayNameSQL("p")+`, p.net_base_value, COALESCE(p.net_dimension, ''),
		       (SELECT COUNT(*) FROM items i
		         CROSS JOIN item_instances ii ON ii.item_id = i.id AND ii.household_id = i.household_id
		         WHERE i.product_id = p.id AND i.household_id = ? AND ii.household_id = ? AND ii.removed_at IS NULL),
		       COALESCE((
		         SELECT 1 FROM item_targets t
		         JOIN items it ON it.id = t.item_id AND it.household_id = t.household_id
		         WHERE it.product_id = p.id AND it.household_id = ? AND t.household_id = ? AND t.value = 0
		         LIMIT 1
		       ), 0)
		FROM products p
		WHERE p.id IN (`+sqlx.Placeholders(len(ids))+`)
		ORDER BY p.id`, args...)
	if err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		var m Member
		var net sql.NullFloat64
		var noRestock int
		if err := rows.Scan(&m.ProductID, &m.Name, &net, &m.Dimension, &m.OnHand, &noRestock); err != nil {
			return nil, fmt.Errorf("could not read supply settings: %w", err)
		}
		if net.Valid {
			v := net.Float64
			m.NetBase = &v
		}
		m.NoRestock = noRestock != 0
		out = append(out, m)
	}
	return out, rows.Err()
}

func overrideNotices(ctx context.Context, scope tenant.Scope, q querier, ids []string) ([]OverrideNotice, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	query := `
		SELECT i.product_id, ` + product.DisplayNameSQL("p") + `,
			CASE WHEN t.kind = 'months' THEN t.value END,
			CASE WHEN t.kind = 'amount' THEN t.value END,
			p.net_base_value, COALESCE(p.net_dimension, '')
		FROM item_targets t
		JOIN items i ON i.id = t.item_id AND i.household_id = t.household_id
		JOIN products p ON p.id = i.product_id
		WHERE t.household_id = ? AND i.household_id = ? AND t.value > 0 AND i.product_id IN (` + sqlx.Placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+3)
	args = append(args, scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	defer rows.Close()
	var notices []OverrideNotice
	for rows.Next() {
		var n OverrideNotice
		var window, qty sql.NullFloat64
		var net sql.NullFloat64
		var dim string
		if err := rows.Scan(&n.ProductID, &n.Name, &window, &qty, &net, &dim); err != nil {
			return nil, fmt.Errorf("could not read supply settings: %w", err)
		}
		if window.Valid && window.Float64 > 0 {
			v := int(math.Round(window.Float64))
			n.WindowMonths = &v
		}
		if qty.Valid && qty.Float64 > 0 {
			count := int(math.Round(qty.Float64))
			n.Quantity = &count
			if net.Valid && net.Float64 > 0 && count > 0 {
				if ounces, _, ok := product.DisplayNetSize(net.Float64*float64(count), dim); ok {
					n.Amount = &ounces
					n.Dimension = dim
				}
			}
		}
		notices = append(notices, n)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	sort.Slice(notices, func(i, j int) bool { return notices[i].ProductID < notices[j].ProductID })
	return notices, nil
}

func deleteOverrides(ctx context.Context, scope tenant.Scope, tx *sql.Tx, ids []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	query := `DELETE FROM supply_overrides WHERE household_id = ? AND product_id IN (` + sqlx.Placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+1)
	args = append(args, scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("could not update supply settings: %w", err)
	}
	itemQuery := `DELETE FROM item_targets WHERE household_id = ? AND value > 0 AND item_id IN (
		SELECT id FROM items WHERE household_id = ? AND product_id IN (` + sqlx.Placeholders(len(ids)) + `))`
	itemArgs := make([]any, 0, len(ids)+2)
	itemArgs = append(itemArgs, scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		itemArgs = append(itemArgs, id)
	}
	if _, err := tx.ExecContext(ctx, itemQuery, itemArgs...); err != nil {
		return fmt.Errorf("could not update supply settings: %w", err)
	}
	return nil
}

func applyTarget(ctx context.Context, scope tenant.Scope, tx *sql.Tx, groupID string, in *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if in == nil {
		return nil
	}
	if err := ValidateTarget(in); err != nil {
		return err
	}
	if in.Clear {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = NULL, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = NULL
			WHERE id = ? AND household_id = ?`, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	if in.Window != nil {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = ?, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = NULL
			WHERE id = ? AND household_id = ?`, *in.Window, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	if in.Items != nil {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = NULL, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = ?
			WHERE id = ? AND household_id = ?`, *in.Items, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	members, err := loadMembers(ctx, scope, tx, groupID)
	if err != nil {
		return err
	}
	dim, err := amountDimension(members, in.Dimension)
	if err != nil {
		return err
	}
	base, _, err := product.BaseFromAmount(*in.Quantity, unitFor(dim))
	if err != nil {
		return invalid("The quantity has to be more than zero and at most 999 ounces.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET window_months = NULL, quantity_base_value = ?, quantity_dimension = ?, goal_items = NULL
		WHERE id = ? AND household_id = ?`, base, dim, groupID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not save the target: %w", err)
	}
	return nil
}

// amountDimension is the unit a total by size is stored in, derived from the
// members. It never falls back to weight. A requested dimension that
// disagrees with the members is refused.
func amountDimension(members []Member, requested string) (string, error) {
	available, dim, blockers := AmountAvailability(members)
	if !available {
		return "", &Error{Code: CodeAmountUnavailable, Msg: amountUnavailableMessage, Blockers: blockers}
	}
	if requested != "" && requested != dim {
		_, conflicting := AmountStatus(requested, members)
		return "", &Error{Code: CodeUnitsMismatch, Msg: unitsMismatchMessage, Blockers: conflicting}
	}
	return dim, nil
}

func unitFor(dim string) string {
	if dim == product.DimensionVolume {
		return "fl oz"
	}
	return "oz"
}
