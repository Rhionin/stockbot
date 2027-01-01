package scan

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/consumption"
	"github.com/Rhionin/stockbot/internal/history"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

var (
	// ErrItemNotFound means the household has no item with that id.
	ErrItemNotFound = errors.New("item not found")
	// ErrNoneOnHand means a stock-out found no unit on the shelf.
	ErrNoneOnHand = errors.New("nothing on hand")
	// ErrLinkNotStocked means linkProductId names a product this household does not stock,
	// including one whose item was wiped. ErrLinkTargetGone is the same refusal.
	ErrLinkNotStocked = errors.New("link target is not stocked")
	ErrLinkTargetGone = ErrLinkNotStocked
	// ErrScanNotFound means the queue has no scan with that id.
	ErrScanNotFound = errors.New("scan not found")
	// ErrNotPending means the scan was already committed or cancelled.
	ErrNotPending = errors.New("scan is not pending")
	// ErrDirectionUnset means the scan has no stock-in or stock-out direction.
	ErrDirectionUnset = errors.New("scan direction is unset")
	// ErrUnitCountRange means the scan's unit count is outside 1 to MaxUnitCount.
	ErrUnitCountRange = errors.New("unit count is out of range")
	// ErrStockInTooLarge means the scan's unit count times the product's pack
	// count is more than MaxUnitCount shelf units.
	ErrStockInTooLarge = errors.New("stock-in adds too many units")
	// ErrProductUnresolved means the scan has no product yet.
	ErrProductUnresolved = errors.New("product is unresolved")
	// ErrNotStockOut means a backfill was asked for on a scan that is not a stock-out.
	ErrNotStockOut = errors.New("not a stock-out")
)

// NoItemError is a stock-out of a product this household does not stock.
// The scan is left pending, and the person names it before it is committed.
type NoItemError struct{}

func (e *NoItemError) Error() string {
	return "household does not stock this product"
}

// UnitsOnHandError refuses a backfill because the item already has units.
type UnitsOnHandError struct {
	ItemID string
	OnHand int
}

func (e *UnitsOnHandError) Error() string { return "units on hand" }

// openScanCheck is requireOpenScan. The rows-affected test replaces it so a
// commit can reach the pending update with a scan that check would reject.
var openScanCheck = requireOpenScan

// backfillMoveRead is nil in production. Tests set it to fail one of the
// move-id reads after the pair is written.
var backfillMoveRead func(direction string)

// CommitStockIn commits a stock-in scan entry by creating one item instance
// per unit and marking the scan entry as committed. A remembered pack count
// greater than one splits the barcode into that many units, so a 6-pack scan
// with a unit count of 2 puts 12 units on the shelf. Each instance receives
// the scan entry's ScannedAt as stock_in_at and the scan entry's ExpiresAt
// (if set).
//
// This function handles the complete stock-in flow:
// 1. Claims the scan while it is still pending
// 2. Ensures an item exists for the user+product combination
// 3. Creates N item instances with the scan entry's timestamps
//
// All operations are performed within a transaction to ensure atomicity.
// A scan another commit already took returns ErrNotPending and adds nothing.
func (r *Queue) CommitStockIn(ctx context.Context, scope tenant.Scope, scanEntry *ScanEntry) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()
	if err := r.CommitStockInTx(ctx, scope, tx, scanEntry); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}
	return r.PublishAfterIngest(ctx, scope.HouseholdID(), scanEntry.ID, true)
}

// CommitStockInTx commits a stock-in scan inside an existing transaction.
func (r *Queue) CommitStockInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, scanEntry *ScanEntry) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if scanEntry.Direction == nil || *scanEntry.Direction != StockIn {
		return fmt.Errorf("scan entry direction must be stock_in, got %v", scanEntry.Direction)
	}
	if scanEntry.ProductID == nil || *scanEntry.ProductID == "" {
		return fmt.Errorf("scan entry must have a product_id")
	}
	if !ValidUnitCount(scanEntry.UnitCount) {
		return ErrUnitCountRange
	}
	if err := claimScan(ctx, scope, tx, scanEntry.ID); err != nil {
		return err
	}
	if err := openScanCheck(ctx, scope, tx, scanEntry.ID); err != nil {
		return err
	}
	if err := claimPendingScan(ctx, scope, tx, scanEntry.ID, r.now()); err != nil {
		return err
	}
	itemID, err := r.findOrCreateItem(ctx, scope, tx, scanEntry.UserID, *scanEntry.ProductID)
	if err != nil {
		return fmt.Errorf("find/create item: %w", err)
	}
	units, err := stockInUnits(ctx, tx, *scanEntry.ProductID, scanEntry.UnitCount)
	if err != nil {
		return err
	}
	scanID := scanEntry.ID
	if _, _, err := r.recordStockInTx(ctx, scope, tx, itemID, *scanEntry.ProductID, scanEntry.ScannedAt, scanEntry.ExpiresAt, units, "scan", &scanID); err != nil {
		return err
	}
	return r.Trips.MaybeCloseMassStockIn(ctx, scope, tx, r.now())
}

func (r *Queue) now() time.Time {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now().UTC()
}

// trackRestock reports whether a movement is past the opening snapshot.
// During opening the units are already on the shelf, so there is no stock-in
// event and no consumption row. A queue with no supply service reports true:
// hand-built tests keep ledger reset on stock-in and still record usage on
// stock-out. Those tests do not write stock_in_events, because that insert
// also requires a supply service.
func (r *Queue) trackRestock(ctx context.Context, scope tenant.Scope, tx *sql.Tx) (bool, error) {
	if r.Supply == nil {
		return true, nil
	}
	opening, err := r.Supply.OpeningTx(ctx, scope, tx)
	if err != nil {
		return false, fmt.Errorf("could not read supply settings: %w", err)
	}
	return !opening, nil
}

// stockInUnits is the number of shelf units one commit adds.
// A missing pack count, or a count of 1, means the scan's unit count is the
// number of units. A remembered multipack multiplies that count. More than
// MaxUnitCount units in one commit returns ErrStockInTooLarge, so a pack
// count stored before it had an upper bound cannot insert an unbounded number
// of rows or overflow.
func stockInUnits(ctx context.Context, tx *sql.Tx, productID string, unitCount int) (int, error) {
	var pack sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT pack_count FROM products WHERE id = ?`, productID).Scan(&pack)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("that product was not found")
	}
	if err != nil {
		return 0, fmt.Errorf("could not read how many units are in the pack: %w", err)
	}
	if !pack.Valid || pack.Int64 <= 1 {
		return unitCount, nil
	}
	if pack.Int64 > MaxUnitCount || int64(unitCount) > MaxUnitCount/pack.Int64 {
		return 0, ErrStockInTooLarge
	}
	return unitCount * int(pack.Int64), nil
}

// recordStockInTx adds units on the shelf. Once opening is finished it also
// resets the provider ledger and writes one stock-in event for the whole call.
// Opening only records units that are already here. It returns the new
// instance ids and the history move id.
func (r *Queue) recordStockInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID, productID string, at time.Time, expiresAt *time.Time, units int, source string, scanID *string) ([]string, string, error) {
	ids := make([]string, 0, units)
	for i := 0; i < units; i++ {
		instanceID := uuid.NewString()
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO item_instances (id, item_id, household_id, stock_in_at, expires_at)
			VALUES (?, ?, ?, ?, ?)`,
			instanceID,
			itemID,
			scope.HouseholdID(),
			at,
			nullableTime(expiresAt),
		); err != nil {
			return nil, "", fmt.Errorf("create instance %d: %w", i+1, err)
		}
		ids = append(ids, instanceID)
	}
	if len(ids) > 0 {
		if err := inventory.UnshelveItem(ctx, tx, scope, itemID); err != nil {
			return nil, "", err
		}
	}

	trackRestock, err := r.trackRestock(ctx, scope, tx)
	if err != nil {
		return nil, "", err
	}
	if trackRestock && r.Ledger != nil {
		if err := r.Ledger.ResetForItemTx(ctx, scope, tx, itemID, at); err != nil {
			return nil, "", fmt.Errorf("reset ledger: %w", err)
		}
	}
	if trackRestock && r.Supply != nil {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO stock_in_events (household_id, id, product_id, at)
			VALUES (?, COALESCE((SELECT MAX(id) FROM stock_in_events WHERE household_id = ?), 0) + 1, ?, ?)`,
			scope.HouseholdID(), scope.HouseholdID(), productID, at,
		); err != nil {
			return nil, "", fmt.Errorf("record stock-in: %w", err)
		}
	}
	moveID, err := history.AttachStockIn(ctx, scope, tx, history.InNote{
		ItemID: itemID, ProductID: productID, At: at, Source: source, ScanEntryID: scanID,
		Tracked: trackRestock && r.Supply != nil, InstanceIDs: ids,
	})
	if err != nil {
		return nil, "", fmt.Errorf("record stock-in: %w", err)
	}
	if err := stampStockMoves(ctx, scope, tx, itemID); err != nil {
		return nil, "", err
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
		return nil, "", err
	}
	return ids, moveID, nil
}

// recordStockOutTx removes one on-hand unit. A nil instanceID selects the
// earliest expiration, then the earliest acquired, with undated units last —
// the same unit a one-count scan-out commits. After opening, the removal is
// one consumption row. During opening the unit was already here, so it is not usage.
func (r *Queue) recordStockOutTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string, instanceID *string, at time.Time, scanEntryID *string) (string, error) {
	_, moveID, err := r.removeStockOutUnitsTx(ctx, scope, tx, itemID, instanceID, 1, at, scanEntryID)
	return moveID, err
}

// removeStockOutUnitsTx removes up to units on-hand units and records them
// as one stock move. A named instance goes first. Any further units, and
// every unit when none is named, are earliest expiry first. The same expiry,
// and undated units after every dated one, go earliest acquired first, then
// lowest id.
// When the shelf has some but fewer than units, every remaining unit is
// removed and the returned count is how many left. An empty shelf returns
// ErrNoneOnHand and removes nothing. A named instance that is not on the
// shelf is the same refusal as a one-unit pick.
func (r *Queue) removeStockOutUnitsTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string, instanceID *string, units int, at time.Time, scanEntryID *string) (int, string, error) {
	if units < 1 {
		return 0, "", fmt.Errorf("unit count must be at least 1, got %d", units)
	}
	ids, err := r.stockOutInstanceIDs(ctx, scope, tx, itemID, instanceID, units)
	if err != nil {
		return 0, "", err
	}

	usage, err := r.trackRestock(ctx, scope, tx)
	if err != nil {
		return 0, "", err
	}
	var productID string
	if err := tx.QueryRowContext(ctx, `SELECT product_id FROM items WHERE household_id = ? AND id = ?`, scope.HouseholdID(), itemID).Scan(&productID); err != nil {
		return 0, "", fmt.Errorf("find item: %w", err)
	}
	source := "manual"
	if scanEntryID != nil && *scanEntryID != "" {
		source = "scan"
	}
	consumptionIDs := make([]string, 0, len(ids))
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `
			UPDATE item_instances
			SET removed_at = ?, removal_reason = 'consumed'
			WHERE household_id = ? AND id = ?`,
			at, scope.HouseholdID(), id,
		); err != nil {
			return 0, "", fmt.Errorf("remove instance: %w", err)
		}
		if !usage {
			continue
		}
		consumptionID := uuid.NewString()
		if err := consumption.InsertTx(ctx, tx, scope, consumption.NewEvent{
			ID: consumptionID, ItemID: itemID, ConsumedAt: at, ScanEntryID: scanEntryID,
		}); err != nil {
			return 0, "", fmt.Errorf("create consumption event: %w", err)
		}
		consumptionIDs = append(consumptionIDs, consumptionID)
	}
	moveID, err := history.AttachStockOut(ctx, scope, tx, history.OutNote{
		ItemID: itemID, ProductID: productID, At: at, Source: source, ScanEntryID: scanEntryID,
		Tracked: usage, InstanceIDs: ids, ConsumptionIDs: consumptionIDs,
	})
	if err != nil {
		return 0, "", fmt.Errorf("record stock-out: %w", err)
	}
	if err := stampStockMoves(ctx, scope, tx, itemID); err != nil {
		return 0, "", err
	}
	if len(ids) > 0 {
		if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeStock); err != nil {
			return 0, "", err
		}
	}
	return len(ids), moveID, nil
}

// stockOutOrder is earliest expiry first. Units with the same expiry, and
// undated units after every dated one, go earliest acquired first, then lowest id.
const stockOutOrder = " ORDER BY expires_at ASC NULLS LAST, stock_in_at ASC, id ASC"

// stockOutInstanceIDs chooses which on-hand units a stock-out takes.
// The named unit is first when one was picked, and it is excluded from the
// rest so a named unit that is also the earliest is not selected twice.
// The rest follow stockOutOrder.
func (r *Queue) stockOutInstanceIDs(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string, instanceID *string, units int) ([]string, error) {
	if instanceID != nil {
		var exists int
		err := tx.QueryRowContext(ctx, `
			SELECT 1 FROM item_instances
			WHERE household_id = ? AND id = ? AND item_id = ? AND removed_at IS NULL`,
			scope.HouseholdID(), *instanceID, itemID,
		).Scan(&exists)
		if err == sql.ErrNoRows {
			return nil, r.namedInstanceUnavailable(ctx, scope, tx, itemID)
		}
		if err != nil {
			return nil, fmt.Errorf("verify instance: %w", err)
		}
		ids := []string{*instanceID}
		if units == 1 {
			return ids, nil
		}
		more, err := instanceIDs(ctx, tx, `
			SELECT id FROM item_instances
			WHERE household_id = ? AND item_id = ? AND removed_at IS NULL AND id != ?`+stockOutOrder+`
			LIMIT ?`, scope.HouseholdID(), itemID, *instanceID, units-1)
		if err != nil {
			return nil, err
		}
		return append(ids, more...), nil
	}

	ids, err := instanceIDs(ctx, tx, `
		SELECT id FROM item_instances
		WHERE household_id = ? AND item_id = ? AND removed_at IS NULL`+stockOutOrder+`
		LIMIT ?`, scope.HouseholdID(), itemID, units)
	if err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, ErrNoneOnHand
	}
	return ids, nil
}

func instanceIDs(ctx context.Context, tx *sql.Tx, query string, args ...any) ([]string, error) {
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("select instance: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("select instance: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("select instance: %w", err)
	}
	return ids, nil
}

// namedInstanceUnavailable distinguishes a stale pick from an empty shelf.
// The chosen unit is gone. When nothing else is on hand, that is the same
// refusal as a scan-out with no unit to take.
func (r *Queue) namedInstanceUnavailable(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string) error {
	var onHand int
	err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM item_instances
		WHERE household_id = ? AND item_id = ? AND removed_at IS NULL`,
		scope.HouseholdID(), itemID,
	).Scan(&onHand)
	if err != nil {
		return fmt.Errorf("count on hand: %w", err)
	}
	if onHand == 0 {
		return ErrNoneOnHand
	}
	return inventory.ErrInstanceNotFound
}

// MaxUnitCount is the most units one scan may add or remove, the same limit
// the scanner device API applies.
const MaxUnitCount = 999

// ValidUnitCount reports whether n is a unit count a scan may carry.
func ValidUnitCount(n int) bool {
	return n >= 1 && n <= MaxUnitCount
}
