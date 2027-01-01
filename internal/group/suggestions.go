package group

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/Rhionin/stockbot/internal/diagnostic"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/sqlx"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ListSuggestions refreshes look-alike and same-need cards, then returns the open ones.
func (g *Groups) ListSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if err := g.RefreshSuggestions(ctx, scope); err != nil {
		return nil, err
	}
	return g.listOpenSuggestions(ctx, scope)
}

func (g *Groups) listOpenSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	reconcile := diagnostic.Start(ctx, diagnostic.GroupSuggestionsReconcile)
	if err := reconcile.End(g.reconcile(ctx, scope)); err != nil {
		return nil, err
	}
	load := diagnostic.Start(ctx, diagnostic.GroupSuggestionsLoad)
	out, err := g.loadOpenSuggestions(ctx, scope)
	if err := load.End(err); err != nil {
		return nil, err
	}
	members := diagnostic.Start(ctx, diagnostic.GroupSuggestionsMembers)
	if err := members.End(g.populateSuggestionMembers(ctx, scope, out)); err != nil {
		return nil, err
	}
	return out, nil
}

func (g *Groups) loadOpenSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	rows, err := g.reader().QueryContext(ctx, `
		SELECT id, kind, title, proposed_rule, pinned_product_id, existing_group_id, status
		FROM group_suggestions
		WHERE household_id = ? AND status = 'open'
		ORDER BY created_at, id`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	var out []Suggestion
	for rows.Next() {
		s, err := scanSuggestion(rows)
		if err != nil {
			return nil, fmt.Errorf("could not load suggestions: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	if out == nil {
		out = []Suggestion{}
	}
	return out, nil
}

func (g *Groups) populateSuggestionMembers(ctx context.Context, scope tenant.Scope, out []Suggestion) error {
	ids := make([]string, len(out))
	for i := range out {
		ids[i] = out[i].ID
	}
	byID, err := suggestionMembersFor(ctx, scope, g.reader(), ids)
	if err != nil {
		return err
	}
	for i := range out {
		members := byID[out[i].ID]
		if members == nil {
			members = []SuggestionMember{}
		}
		for j := range members {
			members[j].Brand = memberBrand(members[j].Name, out[i].Title)
			members[j].Variety = memberVariety(members[j].Name)
		}
		out[i].Members = members
	}
	return nil
}

// Accept creates a group or adds to the card's existing group.
// A nil productIDs uses the checked rows. Pairs between a checked product and an
// unchecked one are dismissed. The card stays open when a target is still required.
func (g *Groups) Accept(ctx context.Context, scope tenant.Scope, suggestionID string, productIDs []string, target *TargetInput, name string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	defer tx.Rollback()
	s, err := loadSuggestion(ctx, scope, tx, suggestionID)
	if err != nil {
		return Group{}, err
	}
	if s.Status != "open" {
		return Group{}, conflict("That suggestion is already settled.")
	}
	members, err := suggestionMembers(ctx, scope, tx, suggestionID)
	if err != nil {
		return Group{}, err
	}
	included, excluded, err := chooseIncluded(members, productIDs)
	if err != nil {
		return Group{}, err
	}
	title := s.Title
	if strings.TrimSpace(name) != "" {
		title = name
	}
	existingID := s.ExistingGroupID
	if existingID != "" {
		if err := ensureGroup(ctx, scope, tx, existingID); err != nil {
			var ge *Error
			if errors.As(err, &ge) && ge.Code == codeMissing {
				existingID = ""
			} else {
				return Group{}, err
			}
		}
	}
	if existingID == "" {
		byName, err := groupIDByTitle(ctx, scope, tx, title)
		if err != nil {
			return Group{}, err
		}
		existingID = byName
	}
	var groupID string
	if existingID != "" {
		if err := addMembersInTx(ctx, scope, tx, existingID, included, "", target); err != nil {
			return Group{}, err
		}
		groupID = existingID
	} else {
		rule := string(KindSameAsRanOut)
		if Valid(s.ProposedRule) {
			rule = s.ProposedRule
		} else {
			def, err := readDefault(ctx, scope, tx)
			if err != nil {
				return Group{}, err
			}
			rule = string(def)
		}
		pin := ""
		if s.PinnedProductID != "" && contains(included, s.PinnedProductID) {
			pin = s.PinnedProductID
		}
		groupID, err = insertGroup(ctx, scope, tx, title, rule, pin, included, target)
		if err != nil {
			return Group{}, err
		}
	}
	if err := dismissPairs(ctx, scope, tx, excluded, included); err != nil {
		return Group{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE group_suggestions SET status = 'accepted', existing_group_id = ?, title = ?
		WHERE id = ? AND household_id = ?`, groupID, title, suggestionID, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	return g.load(ctx, scope, g.db, groupID)
}

// Dismiss marks every pair in the card and closes it.
func (g *Groups) Dismiss(ctx context.Context, scope tenant.Scope, suggestionID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not dismiss the suggestion: %w", err)
	}
	defer tx.Rollback()
	s, err := loadSuggestion(ctx, scope, tx, suggestionID)
	if err != nil {
		return err
	}
	if s.Status != "open" {
		return conflict("That suggestion is already settled.")
	}
	members, err := suggestionMembers(ctx, scope, tx, suggestionID)
	if err != nil {
		return err
	}
	ids := make([]string, len(members))
	for i, m := range members {
		ids[i] = m.ProductID
	}
	if err := dismissPairs(ctx, scope, tx, ids, ids); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE group_suggestions SET status = 'dismissed' WHERE id = ? AND household_id = ?`, suggestionID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not dismiss the suggestion: %w", err)
	}
	return g.commitStock(ctx, tx, scope.HouseholdID())
}

// Skip leaves the card open.
func (g *Groups) Skip(ctx context.Context, scope tenant.Scope, suggestionID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := loadSuggestion(ctx, scope, g.db, suggestionID)
	return err
}

// DealsFor returns sales for the household items of these products.
func (g *Groups) DealsFor(ctx context.Context, scope tenant.Scope, productIDs []string) ([]shopping.Deal, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	ids := dedupe(productIDs)
	if len(ids) == 0 {
		return nil, nil
	}
	query := `
		SELECT d.item_id, d.price_cents, d.regular_price_cents, d.label, d.source, d.updated_at
		FROM item_deals d
		JOIN items i ON i.id = d.item_id AND i.household_id = d.household_id
		WHERE d.household_id = ? AND i.household_id = ? AND i.product_id IN (` + sqlx.Placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+2)
	args = append(args, scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := g.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("could not load sales: %w", err)
	}
	defer rows.Close()
	var deals []shopping.Deal
	for rows.Next() {
		var deal shopping.Deal
		var price, regular sql.NullInt64
		if err := rows.Scan(&deal.ItemID, &price, &regular, &deal.Label, &deal.Source, &deal.NotedAt); err != nil {
			return nil, fmt.Errorf("could not load sales: %w", err)
		}
		if price.Valid {
			n := int(price.Int64)
			deal.PriceCents = &n
		}
		if regular.Valid {
			n := int(regular.Int64)
			deal.RegularPriceCents = &n
		}
		deals = append(deals, deal)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load sales: %w", err)
	}
	return deals, nil
}

func chooseIncluded(members []SuggestionMember, productIDs []string) (included, excluded []string, err error) {
	allowed := map[string]bool{}
	for _, m := range members {
		allowed[m.ProductID] = true
	}
	if productIDs == nil {
		for _, m := range members {
			if m.Included {
				included = append(included, m.ProductID)
			} else {
				excluded = append(excluded, m.ProductID)
			}
		}
	} else {
		for _, id := range dedupe(productIDs) {
			if !allowed[id] {
				return nil, nil, invalid("That product is not on this suggestion.")
			}
			included = append(included, id)
		}
		in := map[string]bool{}
		for _, id := range included {
			in[id] = true
		}
		for _, m := range members {
			if !in[m.ProductID] {
				excluded = append(excluded, m.ProductID)
			}
		}
	}
	if len(included) == 0 {
		return nil, nil, invalid("Pick at least one product.")
	}
	return included, excluded, nil
}

func dismissPairs(ctx context.Context, scope tenant.Scope, tx *sql.Tx, left, right []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	for _, a := range left {
		for _, b := range right {
			if a == b {
				continue
			}
			lo, hi := a, b
			if lo > hi {
				lo, hi = hi, lo
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO group_suggestion_dismissals (household_id, user_id, product_id_a, product_id_b)
				VALUES (?, ?, ?, ?)
				ON CONFLICT(user_id, product_id_a, product_id_b) DO NOTHING`,
				scope.HouseholdID(), scope.HouseholdID(), lo, hi); err != nil {
				return fmt.Errorf("could not remember that dismissal: %w", err)
			}
		}
	}
	return nil
}

type suggestionRow interface {
	Scan(dest ...any) error
}

func scanSuggestion(row suggestionRow) (Suggestion, error) {
	var s Suggestion
	var rule, pin, existing sql.NullString
	if err := row.Scan(&s.ID, &s.Kind, &s.Title, &rule, &pin, &existing, &s.Status); err != nil {
		return Suggestion{}, err
	}
	if rule.Valid {
		s.ProposedRule = rule.String
	}
	if pin.Valid {
		s.PinnedProductID = pin.String
	}
	if existing.Valid {
		s.ExistingGroupID = existing.String
	}
	s.Members = []SuggestionMember{}
	return s, nil
}

func loadSuggestion(ctx context.Context, scope tenant.Scope, q querier, id string) (Suggestion, error) {
	if err := scope.Require(); err != nil {
		return Suggestion{}, err
	}
	row := q.QueryRowContext(ctx, `
		SELECT id, kind, title, proposed_rule, pinned_product_id, existing_group_id, status
		FROM group_suggestions WHERE id = ? AND household_id = ?`, id, scope.HouseholdID())
	s, err := scanSuggestion(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Suggestion{}, missing("That suggestion is not here.")
	}
	if err != nil {
		return Suggestion{}, fmt.Errorf("could not load suggestions: %w", err)
	}
	return s, nil
}

func suggestionMembers(ctx context.Context, scope tenant.Scope, q querier, id string) ([]SuggestionMember, error) {
	byID, err := suggestionMembersFor(ctx, scope, q, []string{id})
	if err != nil {
		return nil, err
	}
	if members := byID[id]; members != nil {
		return members, nil
	}
	return []SuggestionMember{}, nil
}

// suggestionMembersFor loads the members of several suggestions in two
// queries, so listing the cards does not cost round trips per card.
func suggestionMembersFor(ctx context.Context, scope tenant.Scope, q querier, ids []string) (map[string][]SuggestionMember, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	out := make(map[string][]SuggestionMember, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	holders := make([]string, len(ids))
	args := make([]any, 0, len(ids)+3)
	args = append(args, scope.HouseholdID(), scope.HouseholdID())
	for i, id := range ids {
		holders[i] = "?"
		args = append(args, id)
	}
	args = append(args, scope.HouseholdID())
	rows, err := q.QueryContext(ctx, `
		SELECT m.suggestion_id, m.product_id, COALESCE(`+product.DisplayNameSQL("p")+`, ''), m.included, m.caution,
		       COALESCE(p.image_url, ''), `+product.CategorySQL("p")+`, COALESCE(p.unit_of_measure, ''),
		       p.net_base_value, COALESCE(p.net_dimension, ''), p.pack_count
		FROM group_suggestion_members m
		LEFT JOIN products p ON p.id = m.product_id
		WHERE m.suggestion_id IN (`+strings.Join(holders, ",")+`) AND m.household_id = ?
		ORDER BY m.suggestion_id, m.product_id`, args...)
	if err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	var members []SuggestionMember
	var owners []string
	for rows.Next() {
		var m SuggestionMember
		var owner string
		var included int
		var net sql.NullFloat64
		var pack sql.NullInt64
		var dimension string
		if err := rows.Scan(&owner, &m.ProductID, &m.Name, &included, &m.Caution,
			&m.ImageURL, &m.Category, &m.UnitOfMeasure, &net, &dimension, &pack); err != nil {
			return nil, fmt.Errorf("could not load suggestions: %w", err)
		}
		m.Included = included != 0
		if net.Valid {
			if amount, unit, ok := product.DisplayNetSize(net.Float64, dimension); ok {
				m.NetAmount = &amount
				m.NetUnit = unit
			}
		}
		if pack.Valid && pack.Int64 > 0 {
			n := int(pack.Int64)
			m.PackCount = &n
		}
		members = append(members, m)
		owners = append(owners, owner)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	if err := attachBarcodes(ctx, scope, q, members); err != nil {
		return nil, err
	}
	for i, m := range members {
		out[owners[i]] = append(out[owners[i]], m)
	}
	return out, nil
}

func attachBarcodes(ctx context.Context, scope tenant.Scope, q querier, members []SuggestionMember) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(members) == 0 {
		return nil
	}
	holders := make([]string, 0, len(members))
	args := make([]any, 0, len(members)+1)
	args = append(args, scope.HouseholdID())
	index := make(map[string][]int, len(members))
	for i, member := range members {
		if _, seen := index[member.ProductID]; !seen {
			holders = append(holders, "?")
			args = append(args, member.ProductID)
		}
		index[member.ProductID] = append(index[member.ProductID], i)
	}
	rows, err := q.QueryContext(ctx, `
		SELECT product_id, barcode FROM barcodes
		WHERE household_id = ? AND product_id IN (`+strings.Join(holders, ",")+`)
		ORDER BY barcode`, args...)
	if err != nil {
		return fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var productID, barcode string
		if err := rows.Scan(&productID, &barcode); err != nil {
			return fmt.Errorf("could not load suggestions: %w", err)
		}
		if barcode == "" {
			continue
		}
		for _, i := range index[productID] {
			members[i].Barcodes = append(members[i].Barcodes, barcode)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("could not load suggestions: %w", err)
	}
	return nil
}
