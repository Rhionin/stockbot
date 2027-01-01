// Package scan provides scan queue management functionality.
package scan

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
)

// ScanDirection represents the direction of a scan (stock-in or stock-out).
type ScanDirection string

const (
	StockIn  ScanDirection = "stock_in"
	StockOut ScanDirection = "stock_out"
)

// ScanStatus represents the status of a scan entry.
type ScanStatus string

const (
	Pending   ScanStatus = "pending"
	Flagged   ScanStatus = "flagged"
	Committed ScanStatus = "committed"
	Cancelled ScanStatus = "cancelled"
	// QR is a scanned QR payload rather than a product barcode. It is not looked up.
	QR ScanStatus = "qr"
)

// ScanEntry represents a single item in the scan queue.
type ScanEntry struct {
	ID        string                  `json:"id"`
	UserID    string                  `json:"userId"`
	Barcode   string                  `json:"barcode"`
	ScannedAt time.Time               `json:"scannedAt"`
	Direction *ScanDirection          `json:"direction"` // nil means not yet set
	UnitCount int                     `json:"unitCount"`
	ExpiresAt *time.Time              `json:"expiresAt"`
	Status    ScanStatus              `json:"status"`
	ProductID *string                 `json:"productId"`
	Product   *product.ProductSummary `json:"product,omitempty"` // populated by join queries
	// GroupHint is set by the scan list handler when this product looks like a group.
	// The scan package does not compute it.
	GroupHint   *GroupHint `json:"groupHint,omitempty"`
	CommittedAt *time.Time `json:"committedAt"`
	CreatedAt   time.Time  `json:"createdAt"`
	// DeviceID is the scanner that captured this row. An HTTP scan leaves it empty.
	DeviceID string `json:"-"`
	// ClientScanID is the hub's idempotency key. HTTP scans leave it empty.
	ClientScanID string `json:"-"`
	// OnHand is the household's current shelf count. A link response sets it.
	// The scan list sets it on a stock-out that already has an item: a shelved
	// item is 0, and a removed unit is not counted. It is omitted when the
	// product is unresolved, this household has no item, or the scan is not a
	// stock-out. It is not stored on the scan row.
	OnHand *int `json:"onHand,omitempty"`
	// RemovedCount and RequestedCount are the stock-out figures stored when
	// the scan first committed. Batch retry reads them. They are not scan JSON.
	RemovedCount   *int `json:"-"`
	RequestedCount *int `json:"-"`
}

// GroupHint is the one line on a scan row that offers to add the product to a group.
type GroupHint struct {
	GroupID string `json:"groupId,omitempty"`
	Name    string `json:"name"`
}

// NewEntryFromLookup builds a ScanEntry for a freshly scanned barcode from a
// product lookup result. ProductID and Status are derived from the lookup: a
// found product yields ProductID set and Status Pending; no match yields
// ProductID nil and Status Flagged. UnitCount is always 1. This is the single
// rule both the HTTP scan-create path and ScanListener use, so entries
// created through either path are identical apart from UserID.
func NewEntryFromLookup(userID, barcode string, lookup product.LookupResult, direction *ScanDirection, scannedAt time.Time) ScanEntry {
	status := Pending
	var productID *string
	if lookup.IsFound() {
		productID = &lookup.Product.ID
	} else {
		status = Flagged
	}
	return ScanEntry{
		UserID:    userID,
		Barcode:   barcode,
		ScannedAt: scannedAt,
		Direction: direction,
		UnitCount: 1,
		Status:    status,
		ProductID: productID,
	}
}

// Queue provides database operations for scan entries.
type Queue struct {
	db   *sql.DB
	read *sql.DB

	// Ledger resets the fulfillment ledger for items when stock-in occurs.
	// Only required when providers are configured and the ledger needs
	// to be reset on new stock.
	Ledger interface {
		ResetForItemTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, itemID string, at time.Time) error
	}

	// Trips supplies the put-away hooks a stock-in commit runs. Nil runs none.
	Trips *trip.Maintainer

	// Broadcaster publishes a Scan_Event (and, for commit paths, an
	// Inventory_Event) after each successful mutation. Nil in every existing
	// test and in any caller that doesn't need live updates; publish calls
	// are skipped entirely when nil.
	Broadcaster interface {
		PublishScanEvent(householdID string, entry ScanEntry)
		PublishInventoryEvent(householdID string, item inventory.InventoryItem)
	}

	// Pantry supplies the aggregated InventoryItem for a scan commit's
	// affected item, so CommitStockIn/CommitStockOut can publish an
	// Inventory_Event without duplicating inventory's aggregation logic.
	// Only required when Broadcaster is set.
	Pantry interface {
		GetInventoryItem(ctx context.Context, scope tenant.Scope, itemID string, now time.Time, warningDays int) (*inventory.InventoryItem, error)
	}

	// Supply distinguishes an opening snapshot from a later restock.
	// Nil only in tests that construct a queue directly; the server always sets it.
	Supply *supply.Service

	// Now is the clock CommitStockIn stores in committed_at.
	// Nil means time.Now().UTC, which drops a monotonic reading.
	Now func() time.Time
}

// WithReader sends the queue listing to a read-only pool.
func (r *Queue) WithReader(read *sql.DB) *Queue {
	if read != r.db {
		r.read = read
	}
	return r
}

func (r *Queue) reader() *sql.DB {
	if r.read != nil {
		return r.read
	}
	return r.db
}

// NewQueue creates a new Queue with the given database connection.
func NewQueue(db *sql.DB) *Queue {
	return &Queue{db: db}
}

// scopeUserID is the value stored in a NOT NULL user_id column.
// The household scope is the tenant. An empty user id is filled with that
// household so the column is never blank.
func scopeUserID(scope tenant.Scope, userID string) string {
	if userID == "" {
		return scope.HouseholdID()
	}
	return userID
}

// CreateScanEntry inserts a new scan entry, unless a pending or flagged entry
// already exists for the same household, user, barcode, and direction — in that case
// the existing entry's unit_count is incremented instead of inserting a
// duplicate row, and scanned_at moves to this scan. The queue orders by
// scanned_at, so the open card returns to the top, where a new scan lands,
// for every open client and for a reload. A missing incoming time is treated
// as now. A time older than the card is ignored so a late timestamp cannot
// bury it. If entry.ID is empty, a new UUID is generated for the inserted
// row. Status defaults to "pending" if not set.
func (r *Queue) CreateScanEntry(ctx context.Context, scope tenant.Scope, entry ScanEntry) (*ScanEntry, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("CreateScanEntry: %w", err)
	}
	defer tx.Rollback()
	created, err := r.CreateScanEntryTx(ctx, scope, tx, entry)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("CreateScanEntry: %w", err)
	}
	if created != nil && r.Broadcaster != nil {
		r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *created)
	}
	return created, nil
}

// recordMergedScan applies one more scan to an open entry and publishes that
// entry once. scannedAt is the later of the stored time and this scan: an
// older clock must not pull the card backward. ListScanEntries orders by
// scanned_at, and clients sort the same column newest-first, so one write
// keeps live updates and reloads in the same order.
func (r *Queue) recordMergedScan(ctx context.Context, scope tenant.Scope, id string, unitCount int, scannedAt time.Time) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("recordMergedScan: %w", err)
	}
	defer tx.Rollback()
	if err := r.recordMergedScanTx(ctx, scope, tx, id, unitCount, scannedAt); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("recordMergedScan: %w", err)
	}
	updated, err := r.GetScanEntry(ctx, scope, id)
	if err != nil {
		return err
	}
	if updated != nil && r.Broadcaster != nil {
		r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *updated)
	}
	return nil
}

// GetScanEntry returns the scan entry with the given ID, or nil if no such
// entry exists. Includes joined product information if available.
func (r *Queue) GetScanEntry(ctx context.Context, scope tenant.Scope, id string) (*ScanEntry, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	row := r.db.QueryRowContext(ctx, `
		SELECT 
			se.id, se.user_id, se.barcode, se.scanned_at, se.direction, se.unit_count, 
			se.expires_at, se.status, se.product_id, se.committed_at, se.created_at,
			se.removed_count, se.requested_count,
			p.id, `+product.DisplayNameSQL("p")+`, `+product.CategorySQL("p")+`, COALESCE(p.unit_of_measure, ''), COALESCE(p.image_url, ''), COALESCE(p.external_source, ''), p.pack_count
		FROM scan_entries se
		LEFT JOIN products p ON p.id = se.product_id
		WHERE se.household_id = ? AND se.id = ?`,
		scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID(), id,
	)

	entry, err := scanScanEntry(row, false)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("GetScanEntry: %w", err)
	}
	return entry, nil
}

// findMergeableScanEntry returns the oldest pending or flagged scan entry for
// this household's user, barcode, and direction, or nil if no such entry exists.
// direction is compared with IS rather than = so a nil direction only matches
// an existing entry whose direction is also nil (SQLite's IS is null-safe
// equality), keeping direction an exact-match key including the not-yet-set
// case. Ties are broken by id for a deterministic result.
func (r *Queue) findMergeableScanEntry(ctx context.Context, scope tenant.Scope, userID, barcode string, direction *ScanDirection) (*ScanEntry, error) {
	var directionStr *string
	if direction != nil {
		directionStr = ptr(string(*direction))
	}

	row := r.db.QueryRowContext(ctx, `
		SELECT 
			se.id, se.user_id, se.barcode, se.scanned_at, se.direction, se.unit_count, 
			se.expires_at, se.status, se.product_id, se.committed_at, se.created_at,
			se.removed_count, se.requested_count,
			p.id, `+product.DisplayNameSQL("p")+`, `+product.CategorySQL("p")+`, COALESCE(p.unit_of_measure, ''), COALESCE(p.image_url, ''), COALESCE(p.external_source, ''), p.pack_count
		FROM scan_entries se
		LEFT JOIN products p ON p.id = se.product_id
		WHERE se.household_id = ? AND se.user_id = ? AND se.barcode = ? AND se.direction IS ? AND se.status IN ('pending', 'flagged')
		ORDER BY se.scanned_at ASC, se.id ASC
		LIMIT 1`,
		scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID(), userID, barcode, nullableString(directionStr),
	)

	entry, err := scanScanEntry(row, false)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("findMergeableScanEntry: %w", err)
	}
	return entry, nil
}

// ListScanEntries returns scan entries filtered by status and ordered by
// scanned_at ascending (chronological order). If status is empty, all entries
// are returned. A linked stock-out carries the current on-hand count in this
// same query. A shelved item counts as 0, which is what a stock-out commit
// treats as nothing on hand.
func (r *Queue) ListScanEntries(ctx context.Context, scope tenant.Scope, status ScanStatus) ([]ScanEntry, error) {
	return r.listScanEntries(ctx, scope, listFilter{status: status})
}

// HistoryPageSize is how many scan history rows one page returns.
const HistoryPageSize = 40

// ListOpenScanEntries returns the live queue: pending, flagged and QR entries,
// oldest first. The status filter runs in SQL so committed and cancelled rows
// never leave the database.
func (r *Queue) ListOpenScanEntries(ctx context.Context, scope tenant.Scope) ([]ScanEntry, error) {
	return r.listScanEntries(ctx, scope, listFilter{open: true})
}

// ListScanHistory returns one page of committed or cancelled entries, newest
// page first but oldest first within the page. beforeID is the id of the
// oldest entry the caller already has; empty fetches the newest page.
func (r *Queue) ListScanHistory(ctx context.Context, scope tenant.Scope, status ScanStatus, beforeID string) ([]ScanEntry, error) {
	entries, err := r.listScanEntries(ctx, scope, listFilter{status: status, history: true, beforeID: beforeID})
	if err != nil {
		return nil, err
	}
	for i, j := 0, len(entries)-1; i < j; i, j = i+1, j-1 {
		entries[i], entries[j] = entries[j], entries[i]
	}
	return entries, nil
}

type listFilter struct {
	status   ScanStatus
	open     bool
	history  bool
	beforeID string
}

func (r *Queue) listScanEntries(ctx context.Context, scope tenant.Scope, f listFilter) ([]ScanEntry, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	query, args := buildListQuery(scope, f)

	rows, err := r.reader().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("ListScanEntries: %w", err)
	}
	defer rows.Close()

	var entries []ScanEntry
	for rows.Next() {
		entry, err := scanScanEntry(rows, true)
		if err != nil {
			return nil, fmt.Errorf("ListScanEntries scan: %w", err)
		}
		entries = append(entries, *entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("ListScanEntries rows: %w", err)
	}
	return entries, nil
}

// buildListQuery returns the SQL and arguments for one scan list read.
func buildListQuery(scope tenant.Scope, f listFilter) (string, []any) {
	query := `
		SELECT 
			se.id, se.user_id, se.barcode, se.scanned_at, se.direction, se.unit_count, 
			se.expires_at, se.status, se.product_id, se.committed_at, se.created_at,
			se.removed_count, se.requested_count,
			p.id, ` + product.DisplayNameSQL("p") + `, ` + product.CategorySQL("p") + `, COALESCE(p.unit_of_measure, ''), COALESCE(p.image_url, ''), COALESCE(p.external_source, ''), p.pack_count,
			CASE
				WHEN se.direction = 'stock_out' AND i.id IS NOT NULL THEN
					CASE WHEN i.shelved != 0 THEN 0 ELSE COALESCE(on_hand_counts.n, 0) END
			END
		FROM scan_entries se
		LEFT JOIN products p ON p.id = se.product_id
		LEFT JOIN items i ON i.household_id = se.household_id AND i.product_id = se.product_id
		LEFT JOIN (
			SELECT item_id, COUNT(*) AS n
			FROM item_instances
			WHERE removed_at IS NULL AND household_id = ?
			GROUP BY item_id
		) AS on_hand_counts ON on_hand_counts.item_id = i.id
		WHERE se.household_id = ?`

	args := []any{scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID()}

	if f.open {
		query += ` AND se.status IN ('pending', 'flagged', 'qr')`
	} else if f.status != "" {
		query += ` AND se.status = ?`
		args = append(args, string(f.status))
	}
	if f.history && f.beforeID != "" {
		query += ` AND (se.scanned_at, se.id) < (SELECT scanned_at, id FROM scan_entries WHERE id = ? AND household_id = ?)`
		args = append(args, f.beforeID, scope.HouseholdID())
	}

	if f.history {
		query += ` ORDER BY se.scanned_at DESC, se.id DESC LIMIT ` + strconv.Itoa(HistoryPageSize)
	} else {
		query += ` ORDER BY se.scanned_at ASC`
	}
	return query, args
}

// UpdateScanEntry updates direction, unit_count, expires_at, product_id, and
// status for the given scan entry ID. Field edits go through here. A repeat
// scan does not: CreateScanEntry writes unit_count and scanned_at together so
// the live event carries the new activity time.
//
// Pass nil for fields that should not be updated. To clear a nullable field,
// pass a pointer to a zero value (e.g., &time.Time{} for expires_at).
func (r *Queue) UpdateScanEntry(ctx context.Context, scope tenant.Scope, id string, direction *ScanDirection, unitCount *int, expiresAt *time.Time, productID *string, status *ScanStatus) error {
	if err := scope.Require(); err != nil {
		return err
	}
	query, args, ok := scanEntryUpdate(scope, id, direction, unitCount, expiresAt, productID, status)
	if !ok {
		return nil
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("UpdateScanEntry: %w", err)
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("UpdateScanEntry: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("UpdateScanEntry rows affected: %w", err)
	}
	if n == 0 {
		return fmt.Errorf("UpdateScanEntry: scan entry %q not found", id)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeScans); err != nil {
		return fmt.Errorf("UpdateScanEntry: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("UpdateScanEntry: %w", err)
	}

	updated, err := r.GetScanEntry(ctx, scope, id)
	if err != nil {
		return err
	}

	if updated != nil && r.Broadcaster != nil {
		r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *updated)
	}

	return nil
}

// CommitScanEntry marks a scan entry as committed and records the committed_at
// timestamp. This is a convenience wrapper around UpdateScanEntry.
func (r *Queue) CommitScanEntry(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	now := time.Now().UTC()
	committed := Committed

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("CommitScanEntry: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx,
		`UPDATE scan_entries SET status = ?, committed_at = ? WHERE household_id = ? AND id = ?`,
		string(committed), now, scope.HouseholdID(), id,
	); err != nil {
		return fmt.Errorf("CommitScanEntry: %w", err)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeScans); err != nil {
		return fmt.Errorf("CommitScanEntry: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("CommitScanEntry: %w", err)
	}
	return nil
}

// BatchUpdateScanEntries applies the same direction, unit_count, and expires_at
// to multiple scan entries identified by their IDs. A missing id is skipped so
// the other ids still update. A committed scan is left as it was: a retry must
// not rewrite the card that already committed.
func (r *Queue) BatchUpdateScanEntries(ctx context.Context, scope tenant.Scope, ids []string, direction *ScanDirection, unitCount *int, expiresAt *time.Time) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("BatchUpdateScanEntries begin tx: %w", err)
	}
	defer tx.Rollback()

	changed := make([]string, 0, len(ids))
	for _, id := range ids {
		var status string
		err := tx.QueryRowContext(ctx, `SELECT status FROM scan_entries WHERE household_id = ? AND id = ?`, scope.HouseholdID(), id).Scan(&status)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return fmt.Errorf("BatchUpdateScanEntries: %w", err)
		}
		if status == string(Committed) {
			continue
		}
		if err := r.updateScanEntryInTx(ctx, scope, tx, id, direction, unitCount, expiresAt, nil, nil); err != nil {
			return fmt.Errorf("BatchUpdateScanEntries: %w", err)
		}
		changed = append(changed, id)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("BatchUpdateScanEntries commit: %w", err)
	}

	// The transaction is already committed. A failed re-read here must not
	// make the caller report the saved update as a failure.
	if r.Broadcaster != nil {
		for _, id := range changed {
			updated, err := r.GetScanEntry(ctx, scope, id)
			if err != nil {
				slog.Warn("scan update saved but its event was not sent", slog.Any("err", err))
				break
			}
			if updated != nil {
				r.Broadcaster.PublishScanEvent(scope.HouseholdID(), *updated)
			}
		}
	}

	return nil
}

// updateScanEntryInTx is a helper that updates a scan entry within a transaction.
func (r *Queue) updateScanEntryInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, id string, direction *ScanDirection, unitCount *int, expiresAt *time.Time, productID *string, status *ScanStatus) error {
	query, args, ok := scanEntryUpdate(scope, id, direction, unitCount, expiresAt, productID, status)
	if !ok {
		return nil
	}

	res, err := tx.ExecContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("updateScanEntryInTx: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("updateScanEntryInTx rows affected: %w", err)
	}
	if n == 0 {
		return fmt.Errorf("updateScanEntryInTx: scan entry %q not found", id)
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeScans); err != nil {
		return fmt.Errorf("updateScanEntryInTx: %w", err)
	}
	return nil
}

// scanEntryUpdate is the household-scoped field update. The format string
// names scan_entries and binds household_id together, so a later column list
// cannot drop the tenant predicate. ok is false when no field changes.
func scanEntryUpdate(scope tenant.Scope, id string, direction *ScanDirection, unitCount *int, expiresAt *time.Time, productID *string, status *ScanStatus) (string, []any, bool) {
	sets := make([]string, 0, 5)
	args := make([]any, 0, 7)
	if direction != nil {
		sets = append(sets, "direction = ?")
		args = append(args, nullableString(ptr(string(*direction))))
	}
	if unitCount != nil {
		sets = append(sets, "unit_count = ?")
		args = append(args, *unitCount)
	}
	if expiresAt != nil {
		sets = append(sets, "expires_at = ?")
		args = append(args, nullableTime(expiresAt))
	}
	if productID != nil {
		sets = append(sets, "product_id = ?")
		args = append(args, nullableString(productID))
	}
	if status != nil {
		sets = append(sets, "status = ?")
		args = append(args, string(*status))
	}
	if len(sets) == 0 {
		return "", nil, false
	}
	query := fmt.Sprintf("UPDATE scan_entries SET %s WHERE household_id = ? AND id = ?", strings.Join(sets, ", "))
	args = append(args, scope.HouseholdID(), id)
	return query, args, true
}

// scanScanEntry is a helper that scans a row into a ScanEntry struct.
// It handles nullable fields and optional product join data.
type scanner interface {
	Scan(dest ...interface{}) error
}

func scanScanEntry(row scanner, withOnHand bool) (*ScanEntry, error) {
	var entry ScanEntry
	var direction, productIDCol sql.NullString
	var expiresAt, committedAt sql.NullTime
	var removedCount, requestedCount sql.NullInt64
	var productID, productName, productCategory, productUnitOfMeasure, productImageURL, productExternalSource sql.NullString
	var packCount sql.NullInt64
	var onHand sql.NullInt64

	dest := []any{
		&entry.ID,
		&entry.UserID,
		&entry.Barcode,
		&entry.ScannedAt,
		&direction,
		&entry.UnitCount,
		&expiresAt,
		&entry.Status,
		&productIDCol,
		&committedAt,
		&entry.CreatedAt,
		&removedCount,
		&requestedCount,
		&productID,
		&productName,
		&productCategory,
		&productUnitOfMeasure,
		&productImageURL,
		&productExternalSource,
		&packCount,
	}
	if withOnHand {
		dest = append(dest, &onHand)
	}
	if err := row.Scan(dest...); err != nil {
		return nil, err
	}

	if direction.Valid {
		d := ScanDirection(direction.String)
		entry.Direction = &d
	}
	if expiresAt.Valid {
		entry.ExpiresAt = &expiresAt.Time
	}
	if productIDCol.Valid {
		entry.ProductID = &productIDCol.String
	}
	if committedAt.Valid {
		entry.CommittedAt = &committedAt.Time
	}
	if removedCount.Valid {
		n := int(removedCount.Int64)
		entry.RemovedCount = &n
	}
	if requestedCount.Valid {
		n := int(requestedCount.Int64)
		entry.RequestedCount = &n
	}
	if onHand.Valid {
		n := int(onHand.Int64)
		entry.OnHand = &n
	}

	if productID.Valid {
		entry.Product = &product.ProductSummary{
			ID:             productID.String,
			Name:           productName.String,
			Category:       productCategory.String,
			UnitOfMeasure:  productUnitOfMeasure.String,
			ImageURL:       productImageURL.String,
			ExternalSource: product.ExternalSource(productExternalSource.String),
		}
		if packCount.Valid {
			n := int(packCount.Int64)
			entry.Product.PackCount = &n
		}
	}

	return &entry, nil
}

// Helper functions for nullable types

func ptr[T any](v T) *T {
	return &v
}

func nullableString(s *string) sql.NullString {
	if s == nil || *s == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: *s, Valid: true}
}

func nullableTime(t *time.Time) sql.NullTime {
	if t == nil || t.IsZero() {
		return sql.NullTime{}
	}
	return sql.NullTime{Time: *t, Valid: true}
}
