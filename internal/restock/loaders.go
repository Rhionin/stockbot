package restock

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type tagPair struct {
	categories []string
	groups     []string
}

func loadTags(ctx context.Context, q Queryer) (map[string]tagPair, error) {
	rows, err := q.QueryContext(ctx, `SELECT product_id, categories_tags, food_groups_tags FROM product_off_tags`)
	if err != nil {
		return nil, fmt.Errorf("could not read product tags: %w", err)
	}
	defer rows.Close()
	out := map[string]tagPair{}
	for rows.Next() {
		var id, categories, groups string
		if err := rows.Scan(&id, &categories, &groups); err != nil {
			return nil, fmt.Errorf("could not read product tags: %w", err)
		}
		out[id] = tagPair{categories: decodeTags(categories), groups: decodeTags(groups)}
	}
	return out, rows.Err()
}

func loadBarcodes(ctx context.Context, scope tenant.Scope, q Queryer) (map[string]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT product_id, barcode FROM barcodes
		WHERE household_id = ? OR (source = 'global' AND user_id = '')
		ORDER BY product_id, CASE source WHEN 'user_override' THEN 0 ELSE 1 END, barcode`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read barcodes: %w", err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, barcode string
		if err := rows.Scan(&id, &barcode); err != nil {
			return nil, fmt.Errorf("could not read barcodes: %w", err)
		}
		if _, ok := out[id]; !ok {
			out[id] = barcode
		}
	}
	return out, rows.Err()
}

func loadRemoved(ctx context.Context, scope tenant.Scope, q Queryer) (map[string]bool, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT ic.item_id, c.name
		FROM item_categories ic
		JOIN categories c ON c.id = ic.category_id AND c.household_id = ic.household_id
		WHERE ic.household_id = ? AND ic.removed_at IS NOT NULL`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read categories: %w", err)
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var item, name string
		if err := rows.Scan(&item, &name); err != nil {
			return nil, fmt.Errorf("could not read categories: %w", err)
		}
		out[item+"\x00"+name] = true
	}
	return out, rows.Err()
}

func loadDismissals(ctx context.Context, scope tenant.Scope, q Queryer) (map[string]bool, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `SELECT item_id, category_key FROM category_suggestion_dismissals WHERE household_id = ?`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read dismissed suggestions: %w", err)
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var item, key string
		if err := rows.Scan(&item, &key); err != nil {
			return nil, fmt.Errorf("could not read dismissed suggestions: %w", err)
		}
		out[item+"\x00"+key] = true
	}
	return out, rows.Err()
}

func (t *Targets) categoryByName(ctx context.Context, scope tenant.Scope, name string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	key, err := nameKey(name)
	if err != nil {
		return "", err
	}
	var id string
	err = t.db.QueryRowContext(ctx, `SELECT id FROM categories WHERE household_id = ? AND name_key = ?`, scope.HouseholdID(), key).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != sql.ErrNoRows {
		return "", fmt.Errorf("could not read categories: %w", err)
	}
	created, err := t.CreateCategory(ctx, scope, name)
	if err != nil {
		return "", err
	}
	return created.ID, nil
}

func loadItems(ctx context.Context, scope tenant.Scope, q Queryer) (map[string]*loadedItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT i.id, i.product_id, `+product.DisplayNameSQL("p")+`, COALESCE(p.unit_of_measure, ''),
			COALESCE(g.id, ''), COALESCE(g.name, ''),
			g.goal_items, g.window_months, g.quantity_base_value, COALESCE(g.quantity_dimension, '')
		FROM items i
		JOIN products p ON p.id = i.product_id
		LEFT JOIN product_group_members m ON m.product_id = i.product_id AND m.household_id = i.household_id
		LEFT JOIN product_groups g ON g.id = m.group_id AND g.household_id = i.household_id
		WHERE i.household_id = ? AND i.shelved = 0
		ORDER BY `+product.DisplayNameSQL("p")+`, i.id`,
		scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read restock targets: %w", err)
	}
	defer rows.Close()
	out := map[string]*loadedItem{}
	for rows.Next() {
		var item loadedItem
		var unit string
		if err := rows.Scan(&item.view.ItemID, &item.view.ProductID, &item.view.Name, &unit, &item.view.GroupID, &item.view.GroupName, &item.goalItems, &item.window, &item.quantity, &item.dimension); err != nil {
			return nil, fmt.Errorf("could not read restock targets: %w", err)
		}
		if unit == "" {
			unit = "units"
		}
		item.view.Unit = unit
		out[item.view.ItemID] = &item
	}
	return out, rows.Err()
}

func attachStoredTargets(ctx context.Context, scope tenant.Scope, q Queryer, items map[string]*loadedItem) error {
	if err := scope.Require(); err != nil {
		return err
	}
	rows, err := q.QueryContext(ctx, `SELECT item_id, kind, value FROM item_targets WHERE household_id = ?`, scope.HouseholdID())
	if err != nil {
		return fmt.Errorf("could not read restock targets: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id, kind string
		var value float64
		if err := rows.Scan(&id, &kind, &value); err != nil {
			return fmt.Errorf("could not read restock targets: %w", err)
		}
		item := items[id]
		if item == nil {
			continue
		}
		target := Target{Kind: Kind(kind), Value: value}
		item.view.Input.Item = &target
	}
	return rows.Err()
}

func attachCategories(ctx context.Context, scope tenant.Scope, q Queryer, items map[string]*loadedItem) error {
	if err := scope.Require(); err != nil {
		return err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT ic.item_id, c.id, c.name, ct.kind, ct.value
		FROM item_categories ic
		JOIN categories c ON c.id = ic.category_id AND c.household_id = ic.household_id
		LEFT JOIN category_targets ct ON ct.category_id = c.id AND ct.household_id = c.household_id
		WHERE ic.household_id = ? AND ic.removed_at IS NULL
		ORDER BY c.name`, scope.HouseholdID())
	if err != nil {
		return fmt.Errorf("could not read categories: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var itemID, id, name string
		var kind sql.NullString
		var value sql.NullFloat64
		if err := rows.Scan(&itemID, &id, &name, &kind, &value); err != nil {
			return fmt.Errorf("could not read categories: %w", err)
		}
		item := items[itemID]
		if item == nil {
			continue
		}
		item.memberOf = append(item.memberOf, Membership{ID: id, Name: name})
		if kind.Valid && value.Valid {
			item.categories = append(item.categories, CategoryTarget{ID: id, Name: name, Target: Target{Kind: Kind(kind.String), Value: value.Float64}})
		}
	}
	return rows.Err()
}

type categoryRow struct {
	ID     string
	Name   string
	Target *Target
}

func loadCategoryRows(ctx context.Context, scope tenant.Scope, q Queryer) ([]categoryRow, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT c.id, c.name, ct.kind, ct.value
		FROM categories c
		LEFT JOIN category_targets ct ON ct.category_id = c.id AND ct.household_id = c.household_id
		WHERE c.household_id = ?
		ORDER BY c.name`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read categories: %w", err)
	}
	defer rows.Close()
	var out []categoryRow
	for rows.Next() {
		var row categoryRow
		var kind sql.NullString
		var value sql.NullFloat64
		if err := rows.Scan(&row.ID, &row.Name, &kind, &value); err != nil {
			return nil, fmt.Errorf("could not read categories: %w", err)
		}
		if kind.Valid && value.Valid {
			target := Target{Kind: Kind(kind.String), Value: value.Float64}
			row.Target = &target
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func readHousehold(ctx context.Context, scope tenant.Scope, q Queryer) (Target, error) {
	if err := scope.Require(); err != nil {
		return Target{}, err
	}
	kind, err := readSetting(ctx, scope, q, "supply_target_kind")
	if err != nil {
		return Target{}, fmt.Errorf("could not read the household default: %w", err)
	}
	value, err := readSetting(ctx, scope, q, "supply_target_value")
	if err != nil {
		return Target{}, fmt.Errorf("could not read the household default: %w", err)
	}
	if kind == string(KindAmount) && value != "" {
		return Target{Kind: KindAmount, Value: parseNumber(value, 0)}, nil
	}
	if kind == string(KindMonths) && value != "" {
		return Target{Kind: KindMonths, Value: parseNumber(value, 3)}, nil
	}
	return Target{Kind: KindMonths, Value: 3}, nil
}

func readSetting(ctx context.Context, scope tenant.Scope, q Queryer, key string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var value string
	err := q.QueryRowContext(ctx, `
		SELECT value FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return value, nil
}

func putSetting(ctx context.Context, scope tenant.Scope, q Queryer, key, value string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := q.ExecContext(ctx, `
		INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)
		ON CONFLICT (household_id, key) DO UPDATE SET value = excluded.value`,
		scope.HouseholdID(), key, value)
	if err != nil {
		return fmt.Errorf("could not save the household default: %w", err)
	}
	return nil
}
