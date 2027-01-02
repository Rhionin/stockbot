package shopping

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
)

// BoughtLine is a list line marked bought during the current trip that has
// not been stocked in yet, so the household can still move it back.
type BoughtLine struct {
	ID          string
	ItemID      string
	ProductID   string
	GroupID     string
	Name        string
	Quantity    int
	Source      string
	PurchasedAt time.Time
}

// ListBoughtThisTrip returns the lines marked bought since the trip last
// closed (a put-away or a new cart), newest first. A line stocked in at or
// after it was added is finished, as upsertAutoLine counts it, and is left out.
func (s *Store) ListBoughtThisTrip(ctx context.Context, scope tenant.Scope) ([]BoughtLine, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	db := s.reader()
	tripStart, err := tripClosedAt(ctx, db, household)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `
		SELECT s.id, s.item_id, COALESCE(i.product_id, ''), COALESCE(s.group_id, ''),
			COALESCE(NULLIF(g.name, ''), p.name, ''), s.quantity, s.source,
			CAST(s.purchased_at AS TEXT), CAST(s.created_at AS TEXT)
		FROM shopping_list_items s
		LEFT JOIN items i ON i.id = s.item_id AND i.household_id = s.household_id
		LEFT JOIN products p ON p.id = i.product_id
		LEFT JOIN product_groups g ON g.id = s.group_id AND g.household_id = s.household_id
		WHERE s.household_id = ? AND s.purchased_at IS NOT NULL`, household)
	if err != nil {
		return nil, fmt.Errorf("could not read bought items: %w", err)
	}
	type candidate struct {
		line  BoughtLine
		added time.Time
	}
	var found []candidate
	for rows.Next() {
		var c candidate
		var boughtRaw, addedRaw string
		if err := rows.Scan(&c.line.ID, &c.line.ItemID, &c.line.ProductID, &c.line.GroupID,
			&c.line.Name, &c.line.Quantity, &c.line.Source, &boughtRaw, &addedRaw); err != nil {
			rows.Close()
			return nil, fmt.Errorf("could not read bought items: %w", err)
		}
		if c.line.PurchasedAt, err = parseStoredTime(boughtRaw); err != nil {
			rows.Close()
			return nil, fmt.Errorf("could not read bought items: %w", err)
		}
		if c.added, err = parseStoredTime(addedRaw); err != nil {
			rows.Close()
			return nil, fmt.Errorf("could not read bought items: %w", err)
		}
		if !tripStart.IsZero() && !c.line.PurchasedAt.After(tripStart) {
			continue
		}
		found = append(found, c)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("could not read bought items: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("could not read bought items: %w", err)
	}
	out := make([]BoughtLine, 0, len(found))
	stockIns := map[string][]time.Time{}
	for _, c := range found {
		times, ok := stockIns[c.line.ProductID]
		if !ok {
			if times, err = productStockInTimes(ctx, db, household, c.line.ProductID); err != nil {
				return nil, err
			}
			stockIns[c.line.ProductID] = times
		}
		if stockInFinishesLine(times, c.added) {
			continue
		}
		out = append(out, c.line)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].PurchasedAt.After(out[j].PurchasedAt) })
	return out, nil
}

// MarkNotPurchased moves a bought line back onto the list.
func (s *Store) MarkNotPurchased(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not move that back to the list: %w", err)
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		`UPDATE shopping_list_items SET purchased_at = NULL WHERE id = ? AND household_id = ?`,
		id, scope.HouseholdID())
	if err != nil {
		return fmt.Errorf("could not move that back to the list: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("could not move that back to the list: %w", err)
	}
	if n == 0 {
		return ErrItemNotFound
	}
	if err := s.commitList(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not move that back to the list: %w", err)
	}
	return nil
}

func tripClosedAt(ctx context.Context, db *sql.DB, household string) (time.Time, error) {
	var raw sql.NullString
	err := db.QueryRowContext(ctx, `SELECT trip_closed_at FROM households WHERE id = ?`, household).Scan(&raw)
	if err == sql.ErrNoRows {
		return time.Time{}, nil
	}
	if err != nil {
		return time.Time{}, fmt.Errorf("could not read the current trip: %w", err)
	}
	if !raw.Valid || raw.String == "" {
		return time.Time{}, nil
	}
	t, err := trip.ParseTime(raw.String)
	if err != nil {
		return time.Time{}, fmt.Errorf("could not read the current trip: %w", err)
	}
	return t, nil
}

func productStockInTimes(ctx context.Context, db *sql.DB, household, productID string) ([]time.Time, error) {
	if productID == "" {
		return nil, nil
	}
	rows, err := db.QueryContext(ctx,
		`SELECT CAST(at AS TEXT) FROM stock_in_events WHERE household_id = ? AND product_id = ?`,
		household, productID)
	if err != nil {
		return nil, fmt.Errorf("could not read stock-in events: %w", err)
	}
	defer rows.Close()
	var times []time.Time
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, fmt.Errorf("could not read stock-in events: %w", err)
		}
		at, err := parseStoredTime(raw)
		if err != nil {
			return nil, fmt.Errorf("could not read stock-in events: %w", err)
		}
		times = append(times, at)
	}
	return times, rows.Err()
}
