// Package listmodel reads the household data the shopping-list response is built from.
package listmodel

import (
	"context"
	"database/sql"
	"log/slog"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/sqlx"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// Edit is an edit made to a list line this trip.
type Edit struct {
	Actor *string
	Name  *string
	At    *string
}

// Touched reads the lines edited this trip. An edit from an earlier
// trip no longer counts.
func Touched(ctx context.Context, db *sql.DB, scope tenant.Scope) (map[string]Edit, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT id, touched_by_user_id, touched_at FROM shopping_list_items
		WHERE household_id = ? AND purchased_at IS NULL AND `+shopping.EditActiveSQL,
		scope.HouseholdID())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Edit{}
	actors := map[string]string{}
	for rows.Next() {
		var id string
		var actor, at sql.NullString
		if err := rows.Scan(&id, &actor, &at); err != nil {
			return nil, err
		}
		var edit Edit
		if actor.Valid && actor.String != "" {
			edit.Actor = &actor.String
			actors[actor.String] = ""
		}
		if at.Valid && at.String != "" {
			edit.At = &at.String
		}
		out[id] = edit
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	ResolveActorDisplayNames(ctx, db, actors)
	for id, edit := range out {
		if edit.Actor != nil {
			if name := actors[*edit.Actor]; name != "" {
				edit.Name = &name
				out[id] = edit
			}
		}
	}
	return out, nil
}

// ResolveActorDisplayNames fills each user id key of actors with the user's name; ids it cannot resolve stay as given.
func ResolveActorDisplayNames(ctx context.Context, db *sql.DB, actors map[string]string) {
	if len(actors) == 0 || db == nil {
		return
	}
	args := make([]any, 0, len(actors))
	for id := range actors {
		args = append(args, id)
	}
	q := `SELECT id, COALESCE(name, '') FROM users WHERE id IN (` + sqlx.Placeholders(len(args)) + `)`
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		slog.Warn("actor_display_names_unavailable", "err", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			slog.Warn("actor_display_names_unavailable", "err", err)
			return
		}
		actors[id] = name
	}
	if err := rows.Err(); err != nil {
		slog.Warn("actor_display_names_unavailable", "err", err)
	}
}

// ChangesCursor returns the household's current list change cursor.
func ChangesCursor(ctx context.Context, db *sql.DB, household string) (string, error) {
	v, err := changes.Version(ctx, db, household, changes.ScopeList)
	if err != nil {
		return "", err
	}
	return changes.Cursor(household, changes.ScopeList, v), nil
}

// HouseholdTripSeq reads the household's current trip sequence number.
func HouseholdTripSeq(ctx context.Context, db *sql.DB, scope tenant.Scope) (int, error) {
	if fn := currentFault(&faultAfterHouseholdTripMeta); fn != nil {
		if err := fn(); err != nil {
			return 0, err
		}
	}
	var seq int
	err := db.QueryRowContext(ctx, `SELECT trip_seq FROM households WHERE id = ?`, scope.HouseholdID()).Scan(&seq)
	return seq, err
}

// ActiveSkips returns the line keys skipped for the current trip.
func ActiveSkips(ctx context.Context, db *sql.DB, scope tenant.Scope) (map[string]struct{}, error) {
	if fn := currentFault(&faultAfterBatchActiveSkips); fn != nil {
		if err := fn(); err != nil {
			return nil, err
		}
	}
	rows, err := db.QueryContext(ctx, `
		SELECT COALESCE(group_id,''), item_id FROM staged_cart_skips s
		JOIN households h ON h.id = s.household_id
		WHERE s.household_id = ? AND h.trip_seq < s.expires_trip`, scope.HouseholdID())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]struct{}{}
	for rows.Next() {
		var groupID, itemID string
		if err := rows.Scan(&groupID, &itemID); err != nil {
			return nil, err
		}
		key := shopping.ItemLineKey(itemID)
		if groupID != "" {
			key = shopping.GroupLineKey(groupID)
		}
		out[key] = struct{}{}
	}
	return out, rows.Err()
}

func distinctIDs(planViews map[string]supply.LinePlanView, pick func(supply.LinePlanView) string) []any {
	ids := make([]any, 0)
	seen := map[string]struct{}{}
	for _, pv := range planViews {
		id := pick(pv)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	return ids
}

func scanNames(rows *sql.Rows, err error) (map[string]string, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}

// OffListProductNames maps product ids on the plan views to display names.
func OffListProductNames(ctx context.Context, db *sql.DB, scope tenant.Scope, planViews map[string]supply.LinePlanView) (map[string]string, error) {
	if hook := currentLookup(&productNamesHook); hook != nil {
		return hook(ctx, db, scope, planViews)
	}
	ids := distinctIDs(planViews, func(pv supply.LinePlanView) string { return pv.ProductID })
	if len(ids) == 0 {
		return map[string]string{}, nil
	}
	query := `SELECT p.id, ` + product.DisplayNameSQL("p") + ` FROM products p WHERE p.id IN (` + sqlx.Placeholders(len(ids)) + `)`
	// DisplayNameSQL binds the household id first.
	args := append([]any{scope.HouseholdID()}, ids...)
	return scanNames(db.QueryContext(ctx, query, args...))
}

// OffListGroupNames maps group ids on the plan views to group names.
func OffListGroupNames(ctx context.Context, db *sql.DB, scope tenant.Scope, planViews map[string]supply.LinePlanView) (map[string]string, error) {
	if hook := currentLookup(&groupNamesHook); hook != nil {
		return hook(ctx, db, scope, planViews)
	}
	ids := distinctIDs(planViews, func(pv supply.LinePlanView) string { return pv.GroupID })
	if len(ids) == 0 {
		return map[string]string{}, nil
	}
	query := `SELECT id, name FROM product_groups WHERE household_id = ? AND id IN (` + sqlx.Placeholders(len(ids)) + `)`
	args := append([]any{scope.HouseholdID()}, ids...)
	return scanNames(db.QueryContext(ctx, query, args...))
}
