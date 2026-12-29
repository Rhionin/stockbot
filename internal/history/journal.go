package history

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/sqlx"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

const (
	trailLimit    = 40
	maxTrailLimit = 100
)

// Journal reads and corrects stock moves.
type Journal struct {
	db   *sql.DB
	read *sql.DB
}

// WithReader lets the household ledger read from a read-only pool when no
// older rows need grouping. A ledger that does need the repair falls back to
// the writer.
func (j *Journal) WithReader(read *sql.DB) *Journal {
	if read != j.db {
		j.read = read
	}
	return j
}

// NewJournal returns the household history.
func NewJournal(db *sql.DB) *Journal {
	return &Journal{db: db}
}

// Product is the newest page of moves for one inventory item in this household.
func (j *Journal) Product(ctx context.Context, scope tenant.Scope, itemID string, now time.Time) (View, error) {
	return j.ProductPage(ctx, scope, itemID, now, Page{})
}

// ProductPage is Product with an optional cursor for older moves.
func (j *Journal) ProductPage(ctx context.Context, scope tenant.Scope, itemID string, now time.Time, page Page) (View, error) {
	if err := scope.Require(); err != nil {
		return View{}, err
	}
	return j.viewOf(ctx, scope, func(tx *sql.Tx) (View, error) {
		return productView(ctx, scope, tx, itemID, now, page)
	})
}

// viewOf builds a view on the read pool when one is configured. The repair
// step only reads once the shelf is grouped; when it has to write, the
// read-only connection refuses and the view is built again on the writer.
func (j *Journal) viewOf(ctx context.Context, scope tenant.Scope, build func(tx *sql.Tx) (View, error)) (View, error) {
	if j.read != nil {
		view, err := j.viewOnReader(ctx, scope, build)
		if err == nil {
			return view, nil
		}
		if !strings.Contains(strings.ToLower(err.Error()), "readonly") {
			return View{}, err
		}
	}
	tx, err := j.db.BeginTx(ctx, nil)
	if err != nil {
		return View{}, err
	}
	defer tx.Rollback()
	if err := ensure(ctx, scope, tx); err != nil {
		return View{}, err
	}
	view, err := build(tx)
	if err != nil {
		return View{}, err
	}
	if err := tx.Commit(); err != nil {
		return View{}, err
	}
	return view, nil
}

func (j *Journal) viewOnReader(ctx context.Context, scope tenant.Scope, build func(tx *sql.Tx) (View, error)) (View, error) {
	tx, err := j.read.BeginTx(ctx, nil)
	if err != nil {
		return View{}, err
	}
	defer tx.Rollback()
	if err := repair(ctx, scope, tx); err != nil {
		return View{}, err
	}
	view, err := build(tx)
	if err != nil {
		return View{}, err
	}
	return view, tx.Commit()
}

// Group is the history of every product in a group, added together.
func (j *Journal) Group(ctx context.Context, scope tenant.Scope, groupID string, now time.Time) (View, error) {
	if err := scope.Require(); err != nil {
		return View{}, err
	}
	return j.viewOf(ctx, scope, func(tx *sql.Tx) (View, error) {
		return groupView(ctx, scope, tx, groupID, now)
	})
}

func productView(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string, now time.Time, page Page) (View, error) {
	if err := scope.Require(); err != nil {
		return View{}, err
	}
	var name, unit, dimension, productID string
	var base sql.NullFloat64
	var pack sql.NullInt64
	var shelved int
	err := tx.QueryRowContext(ctx, `
		SELECT `+product.DisplayNameSQL("p")+`, COALESCE(p.unit_of_measure, ''), p.net_base_value, COALESCE(p.net_dimension, ''), p.pack_count,
			i.product_id, i.shelved
		FROM items i
		JOIN products p ON p.id = i.product_id
		WHERE i.id = ? AND i.household_id = ?`, scope.HouseholdID(), itemID, scope.HouseholdID()).Scan(&name, &unit, &base, &dimension, &pack, &productID, &shelved)
	if err == sql.ErrNoRows {
		return View{}, &NotFoundError{Message: "That product was not found."}
	}
	if err != nil {
		return View{}, err
	}
	onHand, err := countOnHand(ctx, scope, tx, []string{itemID})
	if err != nil {
		return View{}, err
	}
	uses, err := listUses(ctx, scope, tx, []string{itemID}, now)
	if err != nil {
		return View{}, err
	}
	moves, next, err := listMoves(ctx, scope, tx, []string{itemID}, page)
	if err != nil {
		return View{}, err
	}
	shared, err := supply.PaceFor(ctx, scope, tx, now, itemID, "")
	if err != nil {
		return View{}, err
	}
	wiped := shelved != 0
	return View{
		Kind:       "product",
		ID:         itemID,
		ProductID:  productID,
		Name:       name,
		Detail:     productDetail(unit, base, dimension, pack),
		OnHand:     onHand,
		Shelved:    &wiped,
		Pace:       paceFromView(now, onHand, shared, uses),
		Reason:     shared.Reason,
		Moves:      moves,
		NextBefore: next,
	}, nil
}

func groupView(ctx context.Context, scope tenant.Scope, tx *sql.Tx, groupID string, now time.Time) (View, error) {
	if err := scope.Require(); err != nil {
		return View{}, err
	}
	var name string
	err := tx.QueryRowContext(ctx, `
		SELECT name FROM product_groups WHERE id = ? AND household_id = ?`, groupID, scope.HouseholdID()).Scan(&name)
	if err == sql.ErrNoRows {
		return View{}, &NotFoundError{Message: "That group was not found."}
	}
	if err != nil {
		return View{}, err
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT p.id, COALESCE(p.unit_of_measure, ''), p.net_base_value, COALESCE(p.net_dimension, ''), p.pack_count,
			i.id
		FROM product_group_members m
		JOIN products p ON p.id = m.product_id
		LEFT JOIN items i ON i.product_id = p.id AND i.household_id = ?
		WHERE m.group_id = ? AND m.household_id = ?
		ORDER BY `+product.DisplayNameSQL("p")+`, p.id`, scope.HouseholdID(), groupID, scope.HouseholdID(), scope.HouseholdID())
	if err != nil {
		return View{}, err
	}
	var details []string
	var itemIDs []string
	for rows.Next() {
		var productID, unit, dimension string
		var base sql.NullFloat64
		var pack sql.NullInt64
		var itemID sql.NullString
		if err := rows.Scan(&productID, &unit, &base, &dimension, &pack, &itemID); err != nil {
			rows.Close()
			return View{}, err
		}
		details = append(details, productDetail(unit, base, dimension, pack))
		if itemID.Valid && itemID.String != "" {
			itemIDs = append(itemIDs, itemID.String)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return View{}, err
	}
	rows.Close()

	onHand, err := countOnHand(ctx, scope, tx, itemIDs)
	if err != nil {
		return View{}, err
	}
	uses, err := listUses(ctx, scope, tx, itemIDs, now)
	if err != nil {
		return View{}, err
	}
	moves, _, err := listMoves(ctx, scope, tx, itemIDs, Page{})
	if err != nil {
		return View{}, err
	}
	shared, err := supply.PaceFor(ctx, scope, tx, now, "", groupID)
	if err != nil {
		return View{}, err
	}
	return View{
		Kind:   "group",
		ID:     groupID,
		Name:   name,
		Detail: sameDetail(details),
		OnHand: onHand,
		Pace:   paceFromView(now, onHand, shared, uses),
		Reason: shared.Reason,
		Moves:  moves,
	}, nil
}

func countOnHand(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemIDs []string) (int, error) {
	if err := scope.Require(); err != nil {
		return 0, err
	}
	if len(itemIDs) == 0 {
		return 0, nil
	}
	query := `SELECT COUNT(*) FROM item_instances ii
		JOIN items i ON i.id = ii.item_id AND i.household_id = ii.household_id
		WHERE ii.household_id = ? AND ii.removed_at IS NULL AND i.shelved = 0 AND ii.item_id IN (` + sqlx.Placeholders(len(itemIDs)) + `)`
	args := append([]any{scope.HouseholdID()}, idsAsArgs(itemIDs)...)
	var n int
	err := tx.QueryRowContext(ctx, query, args...).Scan(&n)
	return n, err
}

func listUses(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemIDs []string, now time.Time) ([]time.Time, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if len(itemIDs) == 0 {
		return nil, nil
	}
	query := `
		SELECT consumed_at FROM consumption_events
		WHERE household_id = ? AND consumed_at >= ? AND item_id IN (` + sqlx.Placeholders(len(itemIDs)) + `)
		ORDER BY consumed_at`
	args := append([]any{scope.HouseholdID(), now.UTC().Add(-sparkDays * 24 * time.Hour)}, idsAsArgs(itemIDs)...)
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var uses []time.Time
	for rows.Next() {
		var at time.Time
		if err := rows.Scan(&at); err != nil {
			return nil, err
		}
		uses = append(uses, at.UTC())
	}
	return uses, rows.Err()
}

func listMoves(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemIDs []string, page Page) ([]Move, string, error) {
	if err := scope.Require(); err != nil {
		return nil, "", err
	}
	if len(itemIDs) == 0 {
		return []Move{}, "", nil
	}
	limit := page.Limit
	if limit <= 0 {
		limit = trailLimit
	}
	if limit > maxTrailLimit {
		limit = maxTrailLimit
	}
	args := []any{scope.HouseholdID(), scope.HouseholdID()}
	args = append(args, idsAsArgs(itemIDs)...)
	after := ""
	if page.Before != "" {
		cursor, err := parseCursor(page.Before)
		if err != nil {
			return nil, "", err
		}
		after = ` AND (m.at < ? OR (m.at = ? AND (` + directionRank + ` > ? OR (` + directionRank + ` = ? AND m.id < ?))))`
		args = append(args, cursor.at, cursor.at, cursor.rank, cursor.rank, cursor.id)
	}
	query := `
		SELECT m.id, m.direction, m.quantity, m.at, m.source, m.product_id, ` + product.DisplayNameSQL("p") + `, m.item_id
		FROM stock_moves m
		JOIN products p ON p.id = m.product_id
		WHERE m.household_id = ? AND m.item_id IN (` + sqlx.Placeholders(len(itemIDs)) + `)` + after + `
		ORDER BY ` + historyListOrder + `
		LIMIT ?`
	args = append(args, limit+1)
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	moves := []Move{}
	var lastAt time.Time
	for rows.Next() {
		var move Move
		var at time.Time
		if err := rows.Scan(&move.ID, &move.Direction, &move.Quantity, &at, &move.Source, &move.ProductID, &move.ProductName, &move.ItemID); err != nil {
			return nil, "", err
		}
		move.At = at.UTC().Format(time.RFC3339)
		moves = append(moves, move)
		if len(moves) == limit {
			lastAt = at
		}
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	if len(moves) <= limit {
		return moves, "", nil
	}
	moves = moves[:limit]
	return moves, formatCursor(lastAt, moves[limit-1]), nil
}

func loadMove(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string) (moveRow, error) {
	if err := scope.Require(); err != nil {
		return moveRow{}, err
	}
	var move moveRow
	var tracked, unshelved int
	err := tx.QueryRowContext(ctx, `
		SELECT m.id, m.item_id, m.product_id, m.direction, m.quantity, m.at, m.source,
			m.scan_entry_id, m.tracked, m.unshelved
		FROM stock_moves m
		JOIN items i ON i.id = m.item_id AND i.household_id = m.household_id
		WHERE m.id = ? AND m.household_id = ?`, id, scope.HouseholdID()).Scan(
		&move.ID, &move.ItemID, &move.ProductID, &move.Direction, &move.Quantity, &move.At,
		&move.Source, &move.ScanEntryID, &tracked, &unshelved,
	)
	if err == sql.ErrNoRows {
		return moveRow{}, &NotFoundError{Message: "That move is no longer in the history."}
	}
	if err != nil {
		return moveRow{}, err
	}
	move.Tracked = tracked == 1
	move.Unshelved = unshelved == 1
	return move, nil
}

func idsAsArgs(ids []string) []any {
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	return args
}
