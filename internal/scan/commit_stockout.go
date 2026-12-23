package scan

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// claimScan takes the write lock before the status is read. A deferred
// transaction that selects first keeps that snapshot, and a second commit
// then fails the later update instead of seeing the row already committed.
func claimScan(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, `UPDATE scan_entries SET status = status WHERE household_id = ? AND id = ?`, scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("lock scan: %w", err)
	}
	return nil
}

// requireOpenScan rejects a scan that was committed or cancelled after the
// caller read it. Two commits can both pass the handler's check; the
// transaction has to look again before it writes.
func requireOpenScan(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string) error {
	var status string
	err := tx.QueryRowContext(ctx, `SELECT status FROM scan_entries WHERE household_id = ? AND id = ?`, scope.HouseholdID(), id).Scan(&status)
	if err == sql.ErrNoRows {
		return ErrScanNotFound
	}
	if err != nil {
		return fmt.Errorf("read scan: %w", err)
	}
	if status != string(Pending) && status != string(Flagged) {
		return ErrNotPending
	}
	return nil
}

// claimPendingScan marks the scan committed only while it is still pending.
// Zero rows means another commit already took it. The caller rolls the
// transaction back, so this attempt adds or removes no stock.
func claimPendingScan(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string, committedAt time.Time, linkProductID string) error {
	var (
		res sql.Result
		err error
	)
	if linkProductID != "" {
		res, err = tx.ExecContext(ctx, `
			UPDATE scan_entries
			SET product_id = ?, status = ?, committed_at = ?
			WHERE household_id = ? AND id = ? AND status = 'pending'`,
			linkProductID, string(Committed), committedAt, scope.HouseholdID(), id,
		)
	} else {
		res, err = tx.ExecContext(ctx, `
			UPDATE scan_entries
			SET status = ?, committed_at = ?
			WHERE household_id = ? AND id = ? AND status = 'pending'`,
			string(Committed), committedAt, scope.HouseholdID(), id,
		)
	}
	if err != nil {
		return fmt.Errorf("update scan entry: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("update scan entry: %w", err)
	}
	if n == 0 {
		return ErrNotPending
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeScans); err != nil {
		return fmt.Errorf("update scan entry: %w", err)
	}
	return nil
}

// recordStockOutCounts stores the figures a stock-out commit actually produced.
// A later batch retry reports these instead of removing stock again.
func recordStockOutCounts(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string, removed, requested int) error {
	_, err := tx.ExecContext(ctx, `
		UPDATE scan_entries
		SET removed_count = ?, requested_count = ?
		WHERE household_id = ? AND id = ?`,
		removed, requested, scope.HouseholdID(), id,
	)
	if err != nil {
		return fmt.Errorf("record stock-out counts: %w", err)
	}
	return nil
}

// CommitStockOut commits a stock-out scan entry by removing up to its unit
// count and marking the scan entry as committed. The returned count is how
// many units left the shelf. When fewer than the unit count are on hand and
// at least one is, that count is smaller and the commit still succeeds.
//
// If instanceID is nil, units come off earliest expiry first. The same expiry,
// and undated units after every dated one, go earliest acquired first, then
// lowest id. If instanceID is set, that unit goes first and the rest follow
// the same order, excluding the named unit.
//
// A missing household item returns *NoItemError and changes nothing.
// A shelved item is still linked and returns ErrNoneOnHand without ranking links.
// An item with nothing left on the shelf, and no linkProductID, returns
// ErrNoneOnHand and changes nothing.
// Linking onto a live item with nothing on hand stores the barcode and points
// the scan at that product, leaves the scan pending, and returns *EmptyShelfLink.
// A named instance that is not on that item returns ErrNoneOnHand when the
// shelf is empty, and inventory.ErrInstanceNotFound when another unit remains.
// CommitStockOutLink is the explicit choice that adds the scanned barcode
// and decrements that product when a unit is on hand. Nothing is linked on its own.
//
// All of the units leave in one transaction. The scan is claimed while it is
// still pending, before any unit is removed. A second commit of that scan
// returns ErrNotPending and leaves the shelf unchanged.
func (r *Queue) CommitStockOut(ctx context.Context, scope tenant.Scope, scanEntry *ScanEntry, instanceID *string) (int, error) {
	if err := scope.Require(); err != nil {
		return 0, err
	}
	return r.commitStockOut(ctx, scope, scanEntry, instanceID, "")
}

// CommitStockOutLink adds the scanned barcode to linkProductID, keeps that
// product's existing barcodes, and commits the stock-out against the household
// item for linkProductID. The count is how many units left the shelf.
func (r *Queue) CommitStockOutLink(ctx context.Context, scope tenant.Scope, scanEntry *ScanEntry, instanceID *string, linkProductID string) (int, error) {
	if err := scope.Require(); err != nil {
		return 0, err
	}
	if linkProductID == "" {
		return 0, fmt.Errorf("link product id is required")
	}
	return r.commitStockOut(ctx, scope, scanEntry, instanceID, linkProductID)
}

// CommitStockOutTx commits a stock-out scan inside an existing transaction.
func (r *Queue) CommitStockOutTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, scanEntry *ScanEntry, instanceID *string) (int, error) {
	removed, _, err := r.commitStockOutTx(ctx, scope, tx, scanEntry, instanceID)
	return removed, err
}

func (r *Queue) commitStockOutTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, scanEntry *ScanEntry, instanceID *string) (int, string, error) {
	if scanEntry.Direction == nil || *scanEntry.Direction != StockOut {
		return 0, "", fmt.Errorf("scan entry direction must be stock_out, got %v", scanEntry.Direction)
	}
	if scanEntry.ProductID == nil || *scanEntry.ProductID == "" {
		return 0, "", fmt.Errorf("scan entry must have a product_id")
	}
	if err := claimScan(ctx, scope, tx, scanEntry.ID); err != nil {
		return 0, "", err
	}
	if err := openScanCheck(ctx, scope, tx, scanEntry.ID); err != nil {
		return 0, "", err
	}
	targetProductID := *scanEntry.ProductID
	var itemID string
	var shelved int
	err := tx.QueryRowContext(ctx, `
		SELECT id, shelved FROM items
		WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), targetProductID,
	).Scan(&itemID, &shelved)
	if err == nil && shelved != 0 {
		return 0, "", ErrNoneOnHand
	}
	if err == sql.ErrNoRows {
		suggestions, sugErr := r.suggestLinks(ctx, scope, tx, scanEntry)
		if sugErr != nil {
			return 0, "", sugErr
		}
		return 0, "", &NoItemError{Suggestions: suggestions}
	}
	if err != nil {
		return 0, "", fmt.Errorf("find item: %w", err)
	}
	if err := claimPendingScan(ctx, scope, tx, scanEntry.ID, time.Now().UTC(), ""); err != nil {
		return 0, "", err
	}
	scanID := scanEntry.ID
	removed, _, err := r.removeStockOutUnitsTx(ctx, scope, tx, itemID, instanceID, scanEntry.UnitCount, scanEntry.ScannedAt, &scanID)
	if err != nil {
		return 0, "", err
	}
	if err := recordStockOutCounts(ctx, scope, tx, scanEntry.ID, removed, scanEntry.UnitCount); err != nil {
		return 0, "", err
	}
	return removed, itemID, nil
}

func (r *Queue) commitStockOut(ctx context.Context, scope tenant.Scope, scanEntry *ScanEntry, instanceID *string, linkProductID string) (int, error) {
	if scanEntry.Direction == nil || *scanEntry.Direction != StockOut {
		return 0, fmt.Errorf("scan entry direction must be stock_out, got %v", scanEntry.Direction)
	}

	if scanEntry.ProductID == nil || *scanEntry.ProductID == "" {
		return 0, fmt.Errorf("scan entry must have a product_id")
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	if linkProductID == "" {
		removed, _, err := r.commitStockOutTx(ctx, scope, tx, scanEntry, instanceID)
		if err != nil {
			return 0, err
		}
		if err := tx.Commit(); err != nil {
			return 0, fmt.Errorf("commit transaction: %w", err)
		}
		if err := r.PublishAfterIngest(ctx, scope.HouseholdID(), scanEntry.ID, removed > 0); err != nil {
			return 0, err
		}
		return removed, nil
	}

	return r.commitLinkedStockOut(ctx, scope, tx, scanEntry, instanceID, linkProductID)
}

// commitLinkedStockOut stocks out linkProductID's item for a scan whose barcode is being linked to it.
// It commits tx, which the caller opened.
func (r *Queue) commitLinkedStockOut(ctx context.Context, scope tenant.Scope, tx *sql.Tx, scanEntry *ScanEntry, instanceID *string, linkProductID string) (int, error) {
	if err := claimScan(ctx, scope, tx, scanEntry.ID); err != nil {
		return 0, err
	}
	if err := openScanCheck(ctx, scope, tx, scanEntry.ID); err != nil {
		return 0, err
	}

	itemID, err := r.findLinkedItem(ctx, scope, tx, linkProductID)
	if err != nil {
		return 0, err
	}

	var onHand int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM item_instances
		WHERE household_id = ? AND item_id = ? AND removed_at IS NULL`, scope.HouseholdID(), itemID).Scan(&onHand); err != nil {
		return 0, fmt.Errorf("count on hand: %w", err)
	}
	if onHand == 0 {
		// Nothing can be taken out, so the stock-out must not run in this
		// transaction. The barcode and the scan's product commit together
		// first; a later stock-out failure cannot roll that link back, and
		// a failure here rolls both writes back.
		if err := linkBarcode(ctx, scope, tx, scanEntry.Barcode, linkProductID); err != nil {
			return 0, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE scan_entries SET product_id = ? WHERE household_id = ? AND id = ?`,
			linkProductID, scope.HouseholdID(), scanEntry.ID); err != nil {
			return 0, fmt.Errorf("link scan: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return 0, fmt.Errorf("commit transaction: %w", err)
		}
		return 0, r.publishLinkedScan(ctx, scope, scanEntry.ID, &EmptyShelfLink{ItemID: itemID})
	}

	if err := claimPendingScan(ctx, scope, tx, scanEntry.ID, time.Now().UTC(), linkProductID); err != nil {
		return 0, err
	}
	if err := linkBarcode(ctx, scope, tx, scanEntry.Barcode, linkProductID); err != nil {
		return 0, err
	}

	scanID := scanEntry.ID
	removed, _, err := r.removeStockOutUnitsTx(ctx, scope, tx, itemID, instanceID, scanEntry.UnitCount, scanEntry.ScannedAt, &scanID)
	if err != nil {
		return 0, err
	}
	if err := recordStockOutCounts(ctx, scope, tx, scanEntry.ID, removed, scanEntry.UnitCount); err != nil {
		return 0, err
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit transaction: %w", err)
	}
	if err := r.publishCommittedStockOut(ctx, scope, scanEntry.ID, itemID); err != nil {
		return 0, err
	}
	return removed, nil
}

// findLinkedItem returns the id of the household's item for linkProductID, or the error the stock-out should fail with.
func (r *Queue) findLinkedItem(ctx context.Context, scope tenant.Scope, tx *sql.Tx, linkProductID string) (string, error) {
	var itemID string
	var shelved int
	err := tx.QueryRowContext(ctx, `
		SELECT id, shelved FROM items
		WHERE household_id = ? AND product_id = ?`,
		scope.HouseholdID(), linkProductID,
	).Scan(&itemID, &shelved)

	// linkProductId for a missing or wiped product is not a stock-out of this barcode.
	if err == sql.ErrNoRows || (err == nil && shelved != 0) {
		return "", ErrLinkNotStocked
	}
	if err != nil {
		return "", fmt.Errorf("find item: %w", err)
	}
	return itemID, nil
}

// publishCommittedStockOut sends the committed scan and the item's new stock to listeners.
func (r *Queue) publishCommittedStockOut(ctx context.Context, scope tenant.Scope, scanID, itemID string) error {
	if r.Broadcaster == nil {
		return nil
	}
	committed, err := r.GetScanEntry(ctx, scope, scanID)
	if err != nil {
		return err
	}
	if committed != nil {
		r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *committed)
	}
	if r.Pantry != nil {
		invItem, err := r.Pantry.GetInventoryItem(ctx, scope, itemID, time.Now(), inventory.DefaultWarningDays)
		if err != nil {
			return err
		}
		if invItem != nil {
			r.Broadcaster.PublishInventoryEvent(scope.HouseholdID(), *invItem)
		}
	}
	return nil
}

// ResolveFlaggedEntry resolves a flagged scan entry by associating it with a product.
// This function creates a user_override barcode mapping and transitions the scan entry
// from flagged to pending status.
//
// This function handles the complete flagged entry resolution flow:
// 1. Validates the scan entry exists and has status 'flagged'
// 2. Creates a product override (barcodes row with source='user_override')
// 3. Sets the product_id on the scan entry
// 4. Transitions the scan entry status from 'flagged' to 'pending'
//
// All operations are performed within a transaction to ensure atomicity.
func (r *Queue) ResolveFlaggedEntry(ctx context.Context, scope tenant.Scope, scanEntryID, productID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback()

	var barcode, status string
	err = tx.QueryRowContext(ctx, `
		SELECT barcode, status FROM scan_entries WHERE household_id = ? AND id = ?`,
		scope.HouseholdID(), scanEntryID,
	).Scan(&barcode, &status)

	if err == sql.ErrNoRows {
		return fmt.Errorf("scan entry %q not found", scanEntryID)
	}
	if err != nil {
		return fmt.Errorf("query scan entry: %w", err)
	}

	if status != string(Flagged) {
		return fmt.Errorf("scan entry %q has status %q, expected %q", scanEntryID, status, Flagged)
	}

	var productExists bool
	err = tx.QueryRowContext(ctx, `
		SELECT 1 FROM products WHERE id = ?`,
		productID,
	).Scan(&productExists)

	if err == sql.ErrNoRows {
		return fmt.Errorf("product %q not found", productID)
	}
	if err != nil {
		return fmt.Errorf("verify product: %w", err)
	}

	if err := linkBarcode(ctx, scope, tx, barcode, productID); err != nil {
		return err
	}

	pendingStatus := Pending
	err = r.updateScanEntryInTx(ctx, scope, tx, scanEntryID, nil, nil, nil, &productID, &pendingStatus)
	if err != nil {
		return fmt.Errorf("update scan entry: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}

	if r.Broadcaster != nil {
		resolved, err := r.GetScanEntry(ctx, scope, scanEntryID)
		if err != nil {
			return err
		}
		if resolved != nil {
			r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *resolved)
		}
	}

	return nil
}
