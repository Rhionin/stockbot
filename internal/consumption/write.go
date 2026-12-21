package consumption

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// Execer is the transaction or connection a consumption write is already using.
type Execer interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// NewEvent is a consumption event to store. A nil or empty ScanEntryID and
// StockMoveID store NULL.
type NewEvent struct {
	ID          string
	ItemID      string
	ConsumedAt  time.Time
	ScanEntryID *string
	StockMoveID *string
}

// InsertTx stores one consumption event for the scope's household.
func InsertTx(ctx context.Context, ex Execer, scope tenant.Scope, event NewEvent) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx,
		`INSERT INTO consumption_events (id, household_id, item_id, consumed_at, scan_entry_id, stock_move_id)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		event.ID,
		scope.HouseholdID(),
		event.ItemID,
		event.ConsumedAt,
		nullableString(event.ScanEntryID),
		nullableString(event.StockMoveID),
	)
	return err
}

// SetStockMoveTx links an event to the stock move that recorded it.
func SetStockMoveTx(ctx context.Context, ex Execer, scope tenant.Scope, eventID, stockMoveID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx,
		`UPDATE consumption_events SET stock_move_id = ? WHERE id = ? AND household_id = ?`,
		stockMoveID, eventID, scope.HouseholdID())
	return err
}

// DeleteTx removes one event.
func DeleteTx(ctx context.Context, ex Execer, scope tenant.Scope, eventID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx,
		`DELETE FROM consumption_events WHERE id = ? AND household_id = ?`,
		eventID, scope.HouseholdID())
	return err
}

// DeleteByStockMoveTx removes every event linked to a stock move.
func DeleteByStockMoveTx(ctx context.Context, ex Execer, scope tenant.Scope, stockMoveID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx,
		`DELETE FROM consumption_events WHERE household_id = ? AND stock_move_id = ?`,
		scope.HouseholdID(), stockMoveID)
	return err
}

// DeleteAllTx removes every event in the household.
func DeleteAllTx(ctx context.Context, ex Execer, scope tenant.Scope) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx, `DELETE FROM consumption_events WHERE household_id = ?`, scope.HouseholdID())
	return err
}
