package group

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
	"modernc.org/sqlite"
)

const groupSelect = `SELECT id, name, rule, rule_confirmed, pinned_product_id, window_months, quantity_base_value, quantity_dimension, goal_items`

type rowScanner interface{ Scan(dest ...any) error }

func scanGroup(row rowScanner) (Group, error) {
	var view Group
	var pin, dim sql.NullString
	var window, goalItems sql.NullInt64
	var qty sql.NullFloat64
	var confirmed int
	if err := row.Scan(&view.ID, &view.Name, &view.Rule, &confirmed, &pin, &window, &qty, &dim, &goalItems); err != nil {
		return Group{}, err
	}
	view.RuleConfirmed = confirmed != 0
	if pin.Valid {
		view.PinnedProductID = pin.String
	}
	if window.Valid {
		n := int(window.Int64)
		view.WindowMonths = &n
	}
	if qty.Valid && dim.Valid {
		view.hasQuantity = true
		view.quantityBase = qty.Float64
		view.Dimension = dim.String
		if amount, _, ok := product.DisplayNetSize(qty.Float64, dim.String); ok {
			view.Quantity = &amount
		}
	}
	if goalItems.Valid {
		view.goalItems = int(goalItems.Int64)
	}
	view.Version = goalVersion(window, qty, dim, goalItems)
	return view, nil
}

func (g *Groups) load(ctx context.Context, scope tenant.Scope, q querier, id string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	view, err := scanGroup(q.QueryRowContext(ctx, groupSelect+`
		FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()))
	if errors.Is(err, sql.ErrNoRows) {
		return Group{}, missing("That group is not here.")
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not load the group: %w", err)
	}
	members, err := loadMembers(ctx, scope, q, id)
	if err != nil {
		return Group{}, err
	}
	view.Members = members
	view.describe()
	return view, nil
}

// goalVersion changes only when the goal changes.
func goalVersion(window sql.NullInt64, qty sql.NullFloat64, dim sql.NullString, items sql.NullInt64) string {
	raw := fmt.Sprintf("w=%v:%d q=%v:%g d=%v:%s i=%v:%d", window.Valid, window.Int64, qty.Valid, qty.Float64, dim.Valid, dim.String, items.Valid, items.Int64)
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:8])
}

func loadMembers(ctx context.Context, scope tenant.Scope, q querier, groupID string) ([]Member, error) {
	byGroup, err := queryMembers(ctx, scope, q, groupID)
	if err != nil {
		return nil, err
	}
	members := byGroup[groupID]
	if members == nil {
		members = []Member{}
	}
	return members, nil
}

// loadMembersByGroup reads every group's members for the household at once.
func loadMembersByGroup(ctx context.Context, scope tenant.Scope, q querier) (map[string][]Member, error) {
	return queryMembers(ctx, scope, q, "")
}

// membersQuery loads group members with their stock facts; membersArgs supplies its parameters.
var membersQuery = `
		SELECT m.group_id, m.product_id, ` + product.DisplayNameSQL("p") + `,
		       (SELECT COUNT(*) FROM items i
		         CROSS JOIN item_instances ii ON ii.item_id = i.id AND ii.household_id = i.household_id
		         WHERE i.product_id = m.product_id AND i.household_id = ? AND ii.household_id = ? AND ii.removed_at IS NULL),
		       (SELECT i2.id FROM items i2 WHERE i2.product_id = m.product_id AND i2.household_id = ? LIMIT 1),
		       p.net_base_value, p.net_dimension,
		       (SELECT MAX(c.consumed_at) FROM consumption_events c
		         JOIN items i ON i.id = c.item_id AND i.household_id = c.household_id
		         WHERE i.product_id = m.product_id AND i.household_id = ? AND c.household_id = ?),
		       (SELECT MAX(s.at) FROM stock_in_events s WHERE s.product_id = m.product_id AND s.household_id = ?),
		       COALESCE((
		         SELECT 1 FROM item_targets t
		         JOIN items it ON it.id = t.item_id AND it.household_id = t.household_id
		         WHERE it.product_id = m.product_id AND it.household_id = ? AND t.household_id = ? AND t.value = 0
		         LIMIT 1
		       ), 0)
		FROM product_group_members m
		JOIN products p ON p.id = m.product_id
		WHERE m.household_id = ? AND (? = '' OR m.group_id = ?)
		ORDER BY ` + product.DisplayNameSQL("p") + `, m.product_id`

func membersArgs(household, groupID string) []any {
	return []any{household, household, household, household, household, household, household, household, household, household, groupID, groupID, household}
}

// queryMembers reads members of one group, or of every group when groupID is empty.
func queryMembers(ctx context.Context, scope tenant.Scope, q querier, groupID string) (map[string][]Member, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	rows, err := q.QueryContext(ctx, membersQuery, membersArgs(household, groupID)...)
	if err != nil {
		return nil, fmt.Errorf("could not load the group: %w", err)
	}
	defer rows.Close()
	out := map[string][]Member{}
	for rows.Next() {
		var m Member
		var gid string
		var itemID, dim sql.NullString
		var net sql.NullFloat64
		var consumed, stocked sql.NullString
		var noRestock int
		if err := rows.Scan(&gid, &m.ProductID, &m.Name, &m.OnHand, &itemID, &net, &dim, &consumed, &stocked, &noRestock); err != nil {
			return nil, fmt.Errorf("could not load the group: %w", err)
		}
		m.NoRestock = noRestock != 0
		if itemID.Valid && itemID.String != "" {
			id := itemID.String
			m.ItemID = &id
		}
		if net.Valid {
			v := net.Float64
			m.NetBase = &v
		}
		if dim.Valid {
			m.Dimension = dim.String
		}
		if consumed.Valid {
			m.LastConsumedAt = parseDBTime(consumed.String)
		}
		if stocked.Valid {
			m.LastStockedAt = parseDBTime(stocked.String)
		}
		out[gid] = append(out[gid], m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load the group: %w", err)
	}
	return out, nil
}

func ensureGroup(ctx context.Context, scope tenant.Scope, q querier, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var found string
	err := q.QueryRowContext(ctx, `SELECT id FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return missing("That group is not here.")
	}
	if err != nil {
		return fmt.Errorf("could not load the group: %w", err)
	}
	return nil
}

func ensureProducts(ctx context.Context, q querier, ids []string) error {
	for _, id := range ids {
		var found string
		err := q.QueryRowContext(ctx, `SELECT id FROM products WHERE id = ?`, id).Scan(&found)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid("That product is not in the pantry.")
		}
		if err != nil {
			return fmt.Errorf("could not save the group: %w", err)
		}
	}
	return nil
}

func (g *Groups) preflightName(ctx context.Context, scope tenant.Scope, name string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	key, err := nameKey(name)
	if err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("could not save the group: %w", err)
	}
	defer tx.Rollback()
	return ensureNameFree(ctx, scope, tx, key, "")
}

// nameConflict reports a duplicate group name. Only SQLITE_CONSTRAINT_UNIQUE
// (2067) is that conflict. Other constraint codes, such as a foreign key
// (787) or NOT NULL (1299), stay server errors.
func nameConflict(err error) error {
	var driverErr *sqlite.Error
	if !errors.As(err, &driverErr) || driverErr.Code() != sqliteConstraintUnique {
		return nil
	}
	return conflict("A group with that name already exists.")
}

func ensureNameFree(ctx context.Context, scope tenant.Scope, q querier, key, exceptID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var existing string
	err := q.QueryRowContext(ctx, `SELECT id FROM product_groups WHERE household_id = ? AND name_key = ?`, scope.HouseholdID(), key).Scan(&existing)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("could not save the group: %w", err)
	}
	if existing != exceptID {
		return conflict("A group with that name already exists.")
	}
	return nil
}

func nameKey(name string) (string, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return "", invalid("The group needs a name.")
	}
	return key, nil
}

func readDefault(ctx context.Context, scope tenant.Scope, q querier) (Kind, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var raw string
	err := q.QueryRowContext(ctx, `
		SELECT value FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), settingRule).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return KindSameAsRanOut, nil
	}
	if err != nil {
		return "", fmt.Errorf("could not read the default rule: %w", err)
	}
	if !Valid(raw) {
		return KindSameAsRanOut, nil
	}
	return Kind(raw), nil
}

func memberIDs(members []Member) []string {
	ids := make([]string, len(members))
	for i, m := range members {
		ids[i] = m.ProductID
	}
	return ids
}

func memberIDsOf(ctx context.Context, scope tenant.Scope, q querier, groupID string) ([]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `SELECT product_id FROM product_group_members WHERE group_id = ? AND household_id = ? ORDER BY product_id`, groupID, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not update the group: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("could not update the group: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not update the group: %w", err)
	}
	return ids, nil
}

func dedupe(ids []string) []string {
	seen := map[string]struct{}{}
	var out []string
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func contains(ids []string, id string) bool {
	for _, each := range ids {
		if each == id {
			return true
		}
	}
	return false
}

func parseDBTime(s string) time.Time {
	s = strings.TrimSpace(s)
	// time.Time.String appends " m=+…" while a monotonic reading is present.
	// The sqlite driver stores that whole string, and MAX returns it as text.
	if i := strings.Index(s, " m="); i >= 0 {
		s = s[:i]
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02 15:04:05.999999999Z07:00",
		"2006-01-02 15:04:05Z07:00",
		"2006-01-02 15:04:05.999999999",
		"2006-01-02 15:04:05 -0700 MST",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05Z",
	}
	for _, layout := range layouts {
		if parsed, err := time.Parse(layout, s); err == nil {
			return parsed.UTC()
		}
	}
	if parsed, err := time.Parse(time.RFC3339Nano, strings.Replace(s, " ", "T", 1)); err == nil {
		return parsed.UTC()
	}
	return time.Time{}
}

// reconcile closes cards that no longer apply. It runs on the read pool first
// and reaches the writer only when a card has to change.
func (g *Groups) reconcile(ctx context.Context, scope tenant.Scope) error {
	if g.read != nil {
		err := g.onReader(ctx, func(tx *sql.Tx) error { return g.reconcileOpenSuggestions(ctx, scope, tx) })
		if err == nil || !isReadOnlyErr(err) {
			return err
		}
	}
	return g.reconcileOpenSuggestions(ctx, scope, g.db)
}
