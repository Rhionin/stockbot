package scan

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/history"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

// BackfillResult is the pair one backfill commit wrote.
// StockInMoveID is the history in move (source backfill).
// StockOutMoveID is the history out move (source scan).
// Either id undoes the pair.
type BackfillResult struct {
	ItemID         string
	Units          int
	StockInMoveID  string
	StockOutMoveID string
}

// CommitBackfill stocks in unitCount and takes the same number back out at the
// scan's scannedAt. The item must already belong to the scan's household and
// have nothing on hand. The stock-in is recorded as source backfill and is not
// a stock-in event. The stock-out is ordinary usage.
func (r *Queue) CommitBackfill(ctx context.Context, scope tenant.Scope, scanEntry *ScanEntry) (BackfillResult, error) {
	if err := scope.Require(); err != nil {
		return BackfillResult{}, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return BackfillResult{}, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()
	result, err := r.CommitBackfillTx(ctx, scope, tx, scanEntry)
	if err != nil {
		return BackfillResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return BackfillResult{}, fmt.Errorf("commit transaction: %w", err)
	}
	if err := r.PublishAfterIngest(ctx, scope.HouseholdID(), scanEntry.ID, true); err != nil {
		return BackfillResult{}, err
	}
	return result, nil
}

// CommitBackfillTx runs a zero-on-hand stock-out backfill inside an existing transaction.
func (r *Queue) CommitBackfillTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, scanEntry *ScanEntry) (BackfillResult, error) {
	if scanEntry.Direction == nil {
		return BackfillResult{}, ErrDirectionUnset
	}
	if *scanEntry.Direction != StockOut {
		return BackfillResult{}, ErrNotStockOut
	}
	if scanEntry.ProductID == nil || *scanEntry.ProductID == "" {
		return BackfillResult{}, ErrProductUnresolved
	}
	if scanEntry.UnitCount < 1 {
		return BackfillResult{}, fmt.Errorf("unit count must be at least 1, got %d", scanEntry.UnitCount)
	}
	if err := claimScan(ctx, scope, tx, scanEntry.ID); err != nil {
		return BackfillResult{}, err
	}
	if err := openScanCheck(ctx, scope, tx, scanEntry.ID); err != nil {
		return BackfillResult{}, err
	}
	var itemID string
	var shelved int
	err := tx.QueryRowContext(ctx, `
		SELECT id, shelved FROM items
		WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), *scanEntry.ProductID,
	).Scan(&itemID, &shelved)
	if err == sql.ErrNoRows {
		return BackfillResult{}, ErrProductUnresolved
	}
	if err != nil {
		return BackfillResult{}, fmt.Errorf("find item: %w", err)
	}
	wasShelved := shelved != 0
	var onHand int
	if !wasShelved {
		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM item_instances
			WHERE household_id = ? AND item_id = ? AND removed_at IS NULL`, scope.HouseholdID(), itemID).Scan(&onHand); err != nil {
			return BackfillResult{}, fmt.Errorf("count on hand: %w", err)
		}
	}
	if onHand > 0 {
		return BackfillResult{}, &UnitsOnHandError{ItemID: itemID, OnHand: onHand}
	}
	at := scanEntry.ScannedAt
	units := scanEntry.UnitCount
	scanID := scanEntry.ID
	stockInID, stockOutID, err := r.backfillPair(ctx, scope, tx, backfillPairParams{
		itemID: itemID, productID: *scanEntry.ProductID, at: at, units: units, wasShelved: wasShelved,
		scanEntryID: &scanID, stockOutSource: "scan",
	})
	if err != nil {
		return BackfillResult{}, err
	}
	if err := claimPendingScan(ctx, scope, tx, scanEntry.ID, r.now(), ""); err != nil {
		return BackfillResult{}, err
	}
	if err := recordStockOutCounts(ctx, scope, tx, scanEntry.ID, units, scanEntry.UnitCount); err != nil {
		return BackfillResult{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE stock_moves SET household_id = ? WHERE scan_entry_id = ?`,
		scope.HouseholdID(), scanEntry.ID); err != nil {
		return BackfillResult{}, fmt.Errorf("record stock-in: %w", err)
	}
	return BackfillResult{
		ItemID: itemID, Units: units,
		StockInMoveID: stockInID, StockOutMoveID: stockOutID,
	}, nil
}

// BackfillItem stocks in one unit and takes it back out when nothing is on hand.
// It is the manual inventory path for find-by-name stock-out at zero on hand.
func (r *Queue) BackfillItem(ctx context.Context, scope tenant.Scope, itemID string, at time.Time) (BackfillResult, error) {
	if err := scope.Require(); err != nil {
		return BackfillResult{}, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return BackfillResult{}, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var productID string
	var shelved int
	err = tx.QueryRowContext(ctx, `
		SELECT product_id, shelved FROM items
		WHERE household_id = ? AND id = ?`,
		scope.HouseholdID(), itemID,
	).Scan(&productID, &shelved)
	if err == sql.ErrNoRows {
		return BackfillResult{}, ErrItemNotFound
	}
	if err != nil {
		return BackfillResult{}, fmt.Errorf("find item: %w", err)
	}
	wasShelved := shelved != 0
	var onHand int
	if !wasShelved {
		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM item_instances
			WHERE household_id = ? AND item_id = ? AND removed_at IS NULL`, scope.HouseholdID(), itemID).Scan(&onHand); err != nil {
			return BackfillResult{}, fmt.Errorf("count on hand: %w", err)
		}
	}
	if onHand > 0 {
		return BackfillResult{}, &UnitsOnHandError{ItemID: itemID, OnHand: onHand}
	}

	stockInID, stockOutID, err := r.backfillPair(ctx, scope, tx, backfillPairParams{
		itemID: itemID, productID: productID, at: at, units: 1, wasShelved: wasShelved,
		stockOutSource: "manual",
	})
	if err != nil {
		return BackfillResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return BackfillResult{}, fmt.Errorf("commit transaction: %w", err)
	}
	r.publishInventory(ctx, scope, itemID)
	return BackfillResult{
		ItemID: itemID, Units: 1,
		StockInMoveID: stockInID, StockOutMoveID: stockOutID,
	}, nil
}

type backfillPairParams struct {
	itemID         string
	productID      string
	at             time.Time
	units          int
	wasShelved     bool
	scanEntryID    *string
	stockOutSource string
}

func (r *Queue) backfillPair(ctx context.Context, scope tenant.Scope, tx *sql.Tx, p backfillPairParams) (string, string, error) {
	ids := make([]string, 0, p.units)
	for i := 0; i < p.units; i++ {
		instanceID := uuid.NewString()
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO item_instances (id, item_id, household_id, stock_in_at)
			VALUES (?, ?, ?, ?)`,
			instanceID, p.itemID, scope.HouseholdID(), p.at,
		); err != nil {
			return "", "", fmt.Errorf("create instance %d: %w", i+1, err)
		}
		ids = append(ids, instanceID)
	}
	if len(ids) > 0 {
		if err := inventory.UnshelveItem(ctx, tx, scope, p.itemID); err != nil {
			return "", "", err
		}
	}
	stockInID, err := history.AttachStockIn(ctx, scope, tx, history.InNote{
		ItemID: p.itemID, ProductID: p.productID, At: p.at, Source: "backfill",
		ScanEntryID: p.scanEntryID, Tracked: false, InstanceIDs: ids, Unshelved: p.wasShelved,
	})
	if err != nil {
		return "", "", fmt.Errorf("record stock-in: %w", err)
	}
	if backfillMoveRead != nil {
		backfillMoveRead("in")
		if err := ctx.Err(); err != nil {
			return "", "", fmt.Errorf("read backfill stock-in: %w", err)
		}
	}
	usage, err := r.trackRestock(ctx, scope, tx)
	if err != nil {
		return "", "", err
	}
	consumptionIDs := make([]string, 0, p.units)
	for _, instanceID := range ids {
		if _, err := tx.ExecContext(ctx, `
			UPDATE item_instances
			SET removed_at = ?, removal_reason = 'consumed'
			WHERE household_id = ? AND id = ?`, p.at, scope.HouseholdID(), instanceID); err != nil {
			return "", "", fmt.Errorf("remove instance: %w", err)
		}
		if !usage {
			continue
		}
		consumptionID := uuid.NewString()
		if p.scanEntryID != nil {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO consumption_events (id, item_id, household_id, consumed_at, scan_entry_id)
				VALUES (?, ?, ?, ?, ?)`,
				consumptionID, p.itemID, scope.HouseholdID(), p.at, *p.scanEntryID,
			); err != nil {
				return "", "", fmt.Errorf("create consumption event: %w", err)
			}
		} else {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO consumption_events (id, item_id, household_id, consumed_at)
				VALUES (?, ?, ?, ?)`,
				consumptionID, p.itemID, scope.HouseholdID(), p.at,
			); err != nil {
				return "", "", fmt.Errorf("create consumption event: %w", err)
			}
		}
		consumptionIDs = append(consumptionIDs, consumptionID)
	}
	stockOutID, err := history.AttachStockOut(ctx, scope, tx, history.OutNote{
		ItemID: p.itemID, ProductID: p.productID, At: p.at, Source: p.stockOutSource,
		ScanEntryID: p.scanEntryID, Tracked: usage, InstanceIDs: ids,
		ConsumptionIDs: consumptionIDs,
	})
	if err != nil {
		return "", "", fmt.Errorf("record stock-out: %w", err)
	}
	if backfillMoveRead != nil {
		backfillMoveRead("out")
		if err := ctx.Err(); err != nil {
			return "", "", fmt.Errorf("read backfill stock-out: %w", err)
		}
	}
	if err := stampStockMoves(ctx, scope, tx, p.itemID); err != nil {
		return "", "", err
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return "", "", err
	}
	return stockInID, stockOutID, nil
}

// LinkStockOutProduct points a pending or flagged stock-out at a product,
// stores the household barcode override, and creates the household item when
// it does not exist yet. It does not stock anything in or out. The scan stays
// pending. The returned count is how many units of that item are on hand.
func (r *Queue) LinkStockOutProduct(ctx context.Context, scope tenant.Scope, scanID, productID string) (int, error) {
	if err := scope.Require(); err != nil {
		return 0, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var userID, barcode, status, direction string
	err = tx.QueryRowContext(ctx, `
		SELECT user_id, barcode, status, COALESCE(direction, '')
		FROM scan_entries WHERE household_id = ? AND id = ?`, scope.HouseholdID(), scanID).Scan(&userID, &barcode, &status, &direction)
	if err == sql.ErrNoRows {
		return 0, ErrScanNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("query scan entry: %w", err)
	}
	if direction != string(StockOut) {
		return 0, ErrNotStockOut
	}
	if status != string(Pending) && status != string(Flagged) {
		return 0, ErrNotPending
	}

	var productExists int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM products WHERE id = ?`, productID).Scan(&productExists)
	if err == sql.ErrNoRows {
		return 0, ErrLinkTargetGone
	}
	if err != nil {
		return 0, fmt.Errorf("verify product: %w", err)
	}
	var shelved int
	err = tx.QueryRowContext(ctx, `
		SELECT shelved FROM items WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), productID).Scan(&shelved)
	if err == nil && shelved != 0 {
		return 0, ErrLinkTargetGone
	}
	if err != nil && err != sql.ErrNoRows {
		return 0, fmt.Errorf("find item: %w", err)
	}
	if err := linkBarcode(ctx, scope, tx, barcode, productID); err != nil {
		return 0, err
	}
	itemID, err := r.findOrCreateItem(ctx, scope, tx, userID, productID)
	if err != nil {
		return 0, err
	}
	var onHand int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM item_instances ii
		JOIN items i ON i.id = ii.item_id AND i.household_id = ?
		WHERE ii.household_id = ? AND ii.item_id = ? AND ii.removed_at IS NULL AND i.shelved = 0`,
		scope.HouseholdID(), scope.HouseholdID(), itemID).Scan(&onHand); err != nil {
		return 0, fmt.Errorf("count on hand: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE scan_entries SET product_id = ?, status = ? WHERE household_id = ? AND id = ?`,
		productID, string(Pending), scope.HouseholdID(), scanID); err != nil {
		return 0, fmt.Errorf("update scan entry: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit transaction: %w", err)
	}
	if err := r.publishLinkedScan(ctx, scope, scanID, nil); err != nil {
		return 0, err
	}
	return onHand, nil
}

// CountOnHand is how many units of this household's item for the product are
// still on the shelf. A missing item counts as 0.
func (r *Queue) CountOnHand(ctx context.Context, scope tenant.Scope, productID string) (int, error) {
	if err := scope.Require(); err != nil {
		return 0, err
	}
	var n int
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM item_instances ii
		JOIN items i ON i.id = ii.item_id AND i.household_id = ?
		WHERE ii.household_id = ? AND i.product_id = ? AND ii.removed_at IS NULL AND i.shelved = 0`,
		scope.HouseholdID(), scope.HouseholdID(), productID).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("count on hand: %w", err)
	}
	return n, nil
}

// stampStockMoves writes this household onto moves history just inserted.
// Those inserts live outside this package and land on the column default.
func stampStockMoves(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE stock_moves SET household_id = ? WHERE item_id = ?`,
		scope.HouseholdID(), itemID); err != nil {
		return fmt.Errorf("could not save that stock change: %w", err)
	}
	return nil
}

func linkBarcode(ctx context.Context, scope tenant.Scope, tx *sql.Tx, barcode, productID string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO barcodes (barcode, product_id, source, user_id, household_id)
		VALUES (?, ?, 'user_override', ?, ?)
		ON CONFLICT(household_id, barcode, source, user_id) DO UPDATE SET
			product_id = excluded.product_id,
			household_id = excluded.household_id`,
		barcode, productID, scope.HouseholdID(), scope.HouseholdID(),
	)
	if err != nil {
		return fmt.Errorf("link barcode: %w", err)
	}
	return nil
}

func (r *Queue) publishLinkedScan(ctx context.Context, scope tenant.Scope, id string, linkErr error) error {
	if r.Broadcaster != nil {
		if entry, err := r.GetScanEntry(ctx, scope, id); err == nil && entry != nil {
			r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *entry)
		}
	}
	return linkErr
}
