package scan

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

// StockedIn is the unit a manual stock-in added, with the history move that
// records it so the caller can offer an undo.
type StockedIn struct {
	inventory.ItemInstance
	MoveID string `json:"moveId,omitempty"`
}

// StockIn adds one on-hand unit of an item the household already keeps.
// The usage ledger matches a committed one-unit stock-in scan of that product.
func (r *Queue) StockIn(ctx context.Context, scope tenant.Scope, itemID string, at time.Time, expiresAt *time.Time) (*StockedIn, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var productID string
	err = tx.QueryRowContext(ctx, `SELECT product_id FROM items WHERE household_id = ? AND id = ?`, scope.HouseholdID(), itemID).Scan(&productID)
	if err == sql.ErrNoRows {
		return nil, ErrItemNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find item: %w", err)
	}

	ids, moveID, err := r.recordStockInTx(ctx, scope, tx, itemID, productID, at, expiresAt, 1, "manual", nil)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit transaction: %w", err)
	}

	r.publishInventory(ctx, scope, itemID)
	instance, err := r.readInstance(ctx, scope, ids[0])
	if err != nil {
		return nil, err
	}
	return &StockedIn{ItemInstance: *instance, MoveID: moveID}, nil
}

// StockOut removes one on-hand unit of an item, choosing the same unit a
// scan-out would. The usage ledger matches that committed scan.
func (r *Queue) StockOut(ctx context.Context, scope tenant.Scope, itemID string, at time.Time) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var exists int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM items WHERE household_id = ? AND id = ?`, scope.HouseholdID(), itemID).Scan(&exists)
	if err == sql.ErrNoRows {
		return "", ErrItemNotFound
	}
	if err != nil {
		return "", fmt.Errorf("find item: %w", err)
	}
	moveID, err := r.recordStockOutTx(ctx, scope, tx, itemID, nil, at, nil)
	if err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", fmt.Errorf("commit transaction: %w", err)
	}
	r.publishInventory(ctx, scope, itemID)
	return moveID, nil
}

// StockOutInstance removes one specific on-hand unit. It is the same stock-out
// as StockOut, including the usage ledger.
func (r *Queue) StockOutInstance(ctx context.Context, scope tenant.Scope, instanceID string, at time.Time) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var itemID string
	err = tx.QueryRowContext(ctx, `
		SELECT item_id FROM item_instances
		WHERE household_id = ? AND id = ? AND removed_at IS NULL`,
		scope.HouseholdID(), instanceID,
	).Scan(&itemID)
	if err == sql.ErrNoRows {
		return inventory.ErrInstanceNotFound
	}
	if err != nil {
		return fmt.Errorf("find instance: %w", err)
	}
	if _, err := r.recordStockOutTx(ctx, scope, tx, itemID, &instanceID, at, nil); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}
	r.publishInventory(ctx, scope, itemID)
	return nil
}

func (r *Queue) publishInventory(ctx context.Context, scope tenant.Scope, itemID string) {
	if r.Broadcaster == nil || r.Pantry == nil {
		return
	}
	invItem, err := r.Pantry.GetInventoryItem(ctx, scope, itemID, time.Now(), inventory.DefaultWarningDays)
	if err != nil || invItem == nil {
		return
	}
	r.Broadcaster.PublishInventoryEvent(scope.HouseholdID(), *invItem)
}

func (r *Queue) readInstance(ctx context.Context, scope tenant.Scope, id string) (*inventory.ItemInstance, error) {
	var inst inventory.ItemInstance
	var expiresAt, removedAt sql.NullTime
	var removalReason sql.NullString
	err := r.db.QueryRowContext(ctx, `
		SELECT id, item_id, stock_in_at, expires_at, removed_at, removal_reason, created_at
		FROM item_instances WHERE household_id = ? AND id = ?`,
		scope.HouseholdID(), id,
	).Scan(&inst.ID, &inst.ItemID, &inst.StockInAt, &expiresAt, &removedAt, &removalReason, &inst.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("read instance: %w", err)
	}
	if expiresAt.Valid {
		inst.ExpiresAt = &expiresAt.Time
	}
	if removedAt.Valid {
		inst.RemovedAt = &removedAt.Time
	}
	if removalReason.Valid {
		inst.RemovalReason = &removalReason.String
	}
	return &inst, nil
}

// findOrCreateItem retrieves the item ID for a user+product combination,
// creating the item if it doesn't already exist. A shelved row is still
// this household's item: stock-in finds it, and the unshelve trigger puts
// it back on the shelf.
func (r *Queue) findOrCreateItem(ctx context.Context, scope tenant.Scope, tx *sql.Tx, userID, productID string) (string, error) {
	var itemID string
	err := tx.QueryRowContext(ctx, `
		SELECT id FROM items
		WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), productID,
	).Scan(&itemID)

	if err == nil {
		return itemID, nil
	}

	if err != sql.ErrNoRows {
		return "", fmt.Errorf("query item: %w", err)
	}

	itemID = uuid.NewString()
	_, err = tx.ExecContext(ctx, `
		INSERT INTO items (id, user_id, household_id, product_id)
		VALUES (?, ?, ?, ?)`,
		itemID, scopeUserID(scope, userID), scope.HouseholdID(), productID,
	)
	if err != nil {
		return "", fmt.Errorf("create item: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return "", fmt.Errorf("create item: %w", err)
	}
	return itemID, nil
}
