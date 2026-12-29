package restock

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// SuggestionItem is one checkbox on a suggestion card.
type SuggestionItem struct {
	ItemID  string `json:"itemId"`
	Name    string `json:"name"`
	Reason  string `json:"reason"`
	Checked bool   `json:"checked"`
	Source  string `json:"source"`
}

// SuggestionCard is one category's pending suggestions.
type SuggestionCard struct {
	Category     string           `json:"category"`
	CategoryID   string           `json:"categoryId,omitempty"`
	New          bool             `json:"new"`
	FreshOnly    bool             `json:"freshOnly"`
	Note         string           `json:"note,omitempty"`
	Items        []SuggestionItem `json:"items"`
	NotSuggested []string         `json:"notSuggested,omitempty"`
}

// Suggestions lists category ideas the household has not confirmed.
func (t *Targets) Suggestions(ctx context.Context, scope tenant.Scope) ([]SuggestionCard, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	snap, err := Load(ctx, scope, t.reader())
	if err != nil {
		return nil, err
	}
	return suggest(ctx, scope, t.db, snap.Items)
}

// ApplySuggestions adds the chosen items to a category.
func (t *Targets) ApplySuggestions(ctx context.Context, scope tenant.Scope, category string, itemIDs []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(itemIDs) == 0 {
		return fmt.Errorf("Choose at least one item.")
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not apply the suggestions: %w", err)
	}
	defer tx.Rollback()
	id, err := categoryByName(ctx, scope, tx, category)
	if err != nil {
		return err
	}
	snap, err := Load(ctx, scope, tx)
	if err != nil {
		return err
	}
	cards, err := suggest(ctx, scope, tx, snap.Items)
	if err != nil {
		return err
	}
	sourceOf := map[string]string{}
	for _, card := range cards {
		if card.Category != category {
			continue
		}
		for _, item := range card.Items {
			sourceOf[item.ItemID] = item.Source
		}
	}
	for _, itemID := range itemIDs {
		source := sourceOf[itemID]
		if source == "" {
			source = "user"
		}
		if err := setMembership(ctx, scope, tx, itemID, id, source, false); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DismissSuggestions hides a card's items until someone adds them by hand.
func (t *Targets) DismissSuggestions(ctx context.Context, scope tenant.Scope, category string, itemIDs []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	key, err := nameKey(category)
	if err != nil {
		return err
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not dismiss the suggestions: %w", err)
	}
	defer tx.Rollback()
	for _, itemID := range itemIDs {
		if err := ensureItem(ctx, scope, tx, itemID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO category_suggestion_dismissals (household_id, item_id, category_key)
			VALUES (?, ?, ?)
			ON CONFLICT (household_id, item_id, category_key) DO NOTHING`,
			scope.HouseholdID(), itemID, key); err != nil {
			return fmt.Errorf("could not dismiss the suggestion: %w", err)
		}
	}
	return tx.Commit()
}

// SaveOffTags stores raw Open Food Facts tags for a product, dropping en:undefined.
func (t *Targets) SaveOffTags(ctx context.Context, productID string, categories, foodGroups []string) error {
	categories = cleanTags(categories)
	foodGroups = cleanTags(foodGroups)
	catJSON, err := json.Marshal(categories)
	if err != nil {
		return fmt.Errorf("could not save product tags: %w", err)
	}
	groupJSON, err := json.Marshal(foodGroups)
	if err != nil {
		return fmt.Errorf("could not save product tags: %w", err)
	}
	_, err = t.db.ExecContext(ctx, `
		INSERT INTO product_off_tags (product_id, categories_tags, food_groups_tags)
		VALUES (?, ?, ?)
		ON CONFLICT (product_id) DO UPDATE SET
			categories_tags = excluded.categories_tags,
			food_groups_tags = excluded.food_groups_tags`,
		productID, string(catJSON), string(groupJSON))
	if err != nil {
		return fmt.Errorf("could not save product tags: %w", err)
	}
	return nil
}

// CopyLegacy moves supply overrides, fixed item quantities, and don't-restock
// members into item targets. It is safe to run more than once.
func CopyLegacy(ctx context.Context, scope tenant.Scope, q Queryer) error {
	if err := scope.Require(); err != nil {
		return err
	}
	householdID := scope.HouseholdID()
	statements := []struct {
		query string
		args  []any
	}{
		{
			query: `INSERT INTO item_targets (household_id, item_id, kind, value)
		 SELECT ?, i.id,
		   CASE WHEN o.window_months IS NOT NULL THEN 'months' ELSE 'amount' END,
		   CASE WHEN o.window_months IS NOT NULL THEN o.window_months ELSE MIN(o.quantity, 999) END
		 FROM supply_overrides o
		 JOIN items i ON i.product_id = o.product_id AND i.household_id = o.household_id
		 WHERE o.household_id = ?
		   AND NOT EXISTS (SELECT 1 FROM product_group_members m WHERE m.household_id = ? AND m.product_id = o.product_id)
		   AND NOT EXISTS (SELECT 1 FROM item_targets t WHERE t.household_id = ? AND t.item_id = i.id)
		   AND (o.window_months IS NOT NULL OR (o.quantity IS NOT NULL AND o.quantity > 0))`,
			args: []any{householdID, householdID, householdID, householdID},
		},
		{
			query: `INSERT INTO item_targets (household_id, item_id, kind, value)
		 SELECT ?, i.id, 'months', 0
		 FROM product_group_members m
		 JOIN items i ON i.product_id = m.product_id AND i.household_id = m.household_id
		 WHERE m.household_id = ? AND m.no_restock = 1
		   AND NOT EXISTS (SELECT 1 FROM item_targets t WHERE t.household_id = ? AND t.item_id = i.id)`,
			args: []any{householdID, householdID, householdID},
		},
		{
			query: `INSERT INTO item_targets (household_id, item_id, kind, value)
		 SELECT ?, i.id, 'amount', MIN(i.target_quantity, 999)
		 FROM items i
		 WHERE i.household_id = ?
		   AND i.target_quantity > 0
		   AND COALESCE(i.replenishment_mode, 'target') = 'target'
		   AND NOT EXISTS (SELECT 1 FROM item_targets t WHERE t.household_id = ? AND t.item_id = i.id)
		   AND NOT EXISTS (SELECT 1 FROM product_group_members m WHERE m.household_id = ? AND m.product_id = i.product_id)
		   AND NOT EXISTS (SELECT 1 FROM supply_overrides o WHERE o.household_id = ? AND o.product_id = i.product_id)`,
			args: []any{householdID, householdID, householdID, householdID, householdID},
		},
	}
	for _, statement := range statements {
		if _, err := q.ExecContext(ctx, statement.query, statement.args...); err != nil {
			return fmt.Errorf("could not move existing restock targets: %w", err)
		}
	}
	return nil
}

func suggest(ctx context.Context, scope tenant.Scope, q Queryer, items []ItemView) ([]SuggestionCard, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	tags, err := loadTags(ctx, q)
	if err != nil {
		return nil, err
	}
	barcodes, err := loadBarcodes(ctx, scope, q)
	if err != nil {
		return nil, err
	}
	dismissed, err := loadDismissals(ctx, scope, q)
	if err != nil {
		return nil, err
	}
	removed, err := loadRemoved(ctx, scope, q)
	if err != nil {
		return nil, err
	}
	existing := map[string]string{}
	rows, err := q.QueryContext(ctx, `SELECT name_key, id, name FROM categories WHERE household_id = ?`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read categories: %w", err)
	}
	defer rows.Close()
	ids := map[string]string{}
	for rows.Next() {
		var key, id, name string
		if err := rows.Scan(&key, &id, &name); err != nil {
			return nil, fmt.Errorf("could not read categories: %w", err)
		}
		existing[key] = name
		ids[name] = id
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read categories: %w", err)
	}

	type bucket struct {
		card SuggestionCard
	}
	order := []string{}
	buckets := map[string]*bucket{}
	for _, item := range items {
		tag := tags[item.ProductID]
		matches, blocked := Classify(item.Name, tag.categories, tag.groups, barcodes[item.ProductID])
		member := map[string]bool{}
		for _, category := range item.Categories {
			member[category.Name] = true
		}
		for _, match := range matches {
			key, _ := nameKey(match.Category)
			if member[match.Category] || removed[item.ItemID+"\x00"+match.Category] || dismissed[item.ItemID+"\x00"+key] {
				continue
			}
			b := buckets[match.Category]
			if b == nil {
				b = &bucket{card: SuggestionCard{
					Category:   match.Category,
					CategoryID: ids[match.Category],
					New:        ids[match.Category] == "",
					FreshOnly:  match.Category == "Produce",
					Items:      []SuggestionItem{},
				}}
				if match.Category == "Produce" {
					b.card.Note = "Only items marked fresh count as Produce. Canned, frozen, and dried fruit and vegetables stay out."
				}
				buckets[match.Category] = b
				order = append(order, match.Category)
			}
			b.card.Items = append(b.card.Items, SuggestionItem{
				ItemID: item.ItemID, Name: item.Name, Reason: match.Reason, Checked: match.Checked, Source: match.Source,
			})
		}
		if len(blocked) > 0 {
			b := buckets["Produce"]
			if b == nil {
				b = &bucket{card: SuggestionCard{
					Category: "Produce", CategoryID: ids["Produce"], New: ids["Produce"] == "", FreshOnly: true,
					Note:  "Only items marked fresh count as Produce. Canned, frozen, and dried fruit and vegetables stay out.",
					Items: []SuggestionItem{},
				}}
				buckets["Produce"] = b
				order = append(order, "Produce")
			}
			b.card.NotSuggested = append(b.card.NotSuggested, item.Name)
		}
	}
	cards := []SuggestionCard{}
	for _, name := range order {
		card := buckets[name].card
		if len(card.Items) == 0 && len(card.NotSuggested) == 0 {
			continue
		}
		cards = append(cards, card)
	}
	return cards, nil
}
