package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"

	"github.com/Rhionin/stockbot/internal/householdsettings"
)

// Catalog stores household grocery stores.
type Catalog struct {
	db *sql.DB
	// beforePatchTx, when set, runs in Patch just before its write transaction
	// opens; tests use it to commit a competing change at that point.
	beforePatchTx func()
}

// NewCatalog opens the store catalog on db.
func NewCatalog(db *sql.DB) *Catalog {
	return &Catalog{db: db}
}

func (c *Catalog) now() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func (c *Catalog) hasMultiStoreSchema(ctx context.Context) (bool, error) {
	if c == nil || c.db == nil {
		return false, nil
	}
	var name string
	err := c.db.QueryRowContext(ctx, `
		SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stores'`).Scan(&name)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

// List returns every store in order plus household defaults and checking flags.
func (c *Catalog) List(ctx context.Context, scope tenant.Scope, chk CheckingContext) (StoresResponse, error) {
	if err := scope.Require(); err != nil {
		return StoresResponse{}, err
	}
	stores, err := c.loadStores(ctx, scope)
	if err != nil {
		return StoresResponse{}, err
	}
	defaultID, err := c.readDefaultStoreID(ctx, scope)
	if err != nil {
		return StoresResponse{}, err
	}
	lookups, err := c.lookupsEnabled(ctx, scope, chk)
	if err != nil {
		return StoresResponse{}, err
	}
	canConnect, err := c.canConnect(ctx, scope, chk)
	if err != nil {
		return StoresResponse{}, err
	}
	if chk.KrogerDisabled {
		for i := range stores {
			if stores[i].LinkedProvider != nil {
				stores[i].CheckReason = nil
				stores[i].Check = nil
			}
		}
	} else if !lookups {
		for i := range stores {
			if stores[i].LinkedProvider != nil {
				reason := c.checkReason(ctx, scope, chk, stores[i])
				stores[i].CheckReason = reason
			}
		}
	}
	return StoresResponse{
		Stores:         stores,
		DefaultStoreID: defaultID,
		LookupsEnabled: lookups,
		CanConnect:     canConnect,
	}, nil
}

// Create appends a store at the end of household order.
func (c *Catalog) Create(ctx context.Context, scope tenant.Scope, in CreateInput) (Store, error) {
	if err := scope.Require(); err != nil {
		return Store{}, err
	}
	display, key, err := NameKey(in.Name)
	if err != nil {
		return Store{}, err
	}
	kind, err := validateKind(in.Kind)
	if err != nil {
		return Store{}, err
	}
	linked, err := validateLinkedProvider(in.LinkedProvider)
	if err != nil {
		return Store{}, err
	}
	var locID, locChain *string
	if linked != nil {
		if err := validateLocation(linked, in.LocationID, in.LocationChain); err != nil {
			return Store{}, err
		}
		locID = trimPtr(in.LocationID)
		locChain = trimPtr(in.LocationChain)
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return Store{}, fmt.Errorf("could not add the store: %w", err)
	}
	defer tx.Rollback()
	var maxPos int
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(position), -1) FROM stores WHERE household_id = ?`,
		scope.HouseholdID()).Scan(&maxPos); err != nil {
		return Store{}, fmt.Errorf("could not add the store: %w", err)
	}
	id := uuid.NewString()
	when := c.now()
	_, err = tx.ExecContext(ctx, `
		INSERT INTO stores (
			id, household_id, name, name_key, kind, linked_provider,
			location_id, location_chain, position, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, scope.HouseholdID(), display, key, kind, linked, locID, locChain, maxPos+1, when, when)
	if err = sqlUnique(err); err != nil {
		return Store{}, err
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return Store{}, fmt.Errorf("could not add the store: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Store{}, fmt.Errorf("could not add the store: %w", err)
	}
	st, err := c.getStore(ctx, scope, id)
	if err != nil {
		return Store{}, err
	}
	return st, nil
}

// Patch updates one store. The current row is read inside the write
// transaction, so a field the request leaves out keeps whatever another
// request committed meanwhile.
func (c *Catalog) Patch(ctx context.Context, scope tenant.Scope, id string, in PatchInput) (Store, error) {
	if err := scope.Require(); err != nil {
		return Store{}, err
	}
	if c.beforePatchTx != nil {
		c.beforePatchTx()
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return Store{}, fmt.Errorf("could not update the store: %w", err)
	}
	defer tx.Rollback()
	cur, err := getStoreRow(ctx, tx, scope, id)
	if err != nil {
		return Store{}, err
	}
	next, err := mergePatch(cur, in)
	if err != nil {
		return Store{}, err
	}
	if in.MoveLink && next.linked != nil && !ptrEqual(cur.linked, next.linked) {
		if err := releaseLinkTx(ctx, tx, scope, *next.linked, id, c.now()); err != nil {
			return Store{}, fmt.Errorf("could not update the store: %w", err)
		}
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE stores SET name = ?, name_key = ?, kind = ?, linked_provider = ?,
			location_id = ?, location_chain = ?, updated_at = ?
		WHERE id = ? AND household_id = ?`,
		next.name, next.nameKey, next.kind, next.linked, next.locationID, next.locationChain, c.now(), id, scope.HouseholdID())
	if err = sqlUnique(err); err != nil {
		return Store{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Store{}, notFound()
	}
	locationChanged := !ptrEqual(next.locationID, cur.locationID) || !ptrEqual(next.locationChain, cur.locationChain)
	unlinked := cur.linked != nil && next.linked == nil
	if locationChanged || unlinked {
		if err := clearStoreChecksTx(ctx, tx, scope, id); err != nil {
			return Store{}, fmt.Errorf("could not update the store: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return Store{}, fmt.Errorf("could not update the store: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Store{}, fmt.Errorf("could not update the store: %w", err)
	}
	return c.getStore(ctx, scope, id)
}

// mergePatch applies the fields in sets over cur and validates the result.
func mergePatch(cur storeRow, in PatchInput) (storeRow, error) {
	next := cur
	var err error
	if in.Name != nil {
		if next.name, next.nameKey, err = NameKey(*in.Name); err != nil {
			return storeRow{}, err
		}
	}
	if in.Kind != nil {
		if next.kind, err = validateKind(*in.Kind); err != nil {
			return storeRow{}, err
		}
	}
	if in.SetLinked {
		lp := ""
		if in.LinkedProvider != nil {
			lp = strings.TrimSpace(*in.LinkedProvider)
		}
		if lp == "" {
			next.linked, next.locationID, next.locationChain = nil, nil, nil
		} else if next.linked, err = validateLinkedProvider(&lp); err != nil {
			return storeRow{}, err
		}
	}
	if in.SetLocation {
		if next.linked == nil {
			return storeRow{}, invalid("Choose a store location.", "locationId")
		}
		next.locationID = trimPtr(in.LocationID)
		next.locationChain = trimPtr(in.LocationChain)
	}
	if err := validateLocation(next.linked, next.locationID, next.locationChain); err != nil {
		return storeRow{}, err
	}
	return next, nil
}

// releaseLinkTx unlinks every store but keepID from provider, clearing its
// location and checks as an unlink does.
func releaseLinkTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, provider, keepID, when string) error {
	rows, err := tx.QueryContext(ctx, `
		SELECT id FROM stores WHERE household_id = ? AND linked_provider = ? AND id <> ?`,
		scope.HouseholdID(), provider, keepID)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `
			UPDATE stores SET linked_provider = NULL, location_id = NULL, location_chain = NULL, updated_at = ?
			WHERE id = ? AND household_id = ?`, when, id, scope.HouseholdID()); err != nil {
			return err
		}
		if err := clearStoreChecksTx(ctx, tx, scope, id); err != nil {
			return err
		}
	}
	return nil
}

// clearStoreChecksTx drops a store's cached availability and check runs, which
// no longer hold once its location changes or it is unlinked.
func clearStoreChecksTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, id string) error {
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM store_availability WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
		DELETE FROM store_checks WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id)
	return err
}

// SetOrder replaces the full store order.
func (c *Catalog) SetOrder(ctx context.Context, scope tenant.Scope, ids []string, chk CheckingContext) (StoresResponse, error) {
	if err := scope.Require(); err != nil {
		return StoresResponse{}, err
	}
	normalized := make([]string, 0, len(ids))
	seen := map[string]struct{}{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			return StoresResponse{}, invalid("Check what you entered and try again.", "storeIds")
		}
		if _, ok := seen[id]; ok {
			return StoresResponse{}, invalid("Check what you entered and try again.", "storeIds")
		}
		seen[id] = struct{}{}
		normalized = append(normalized, id)
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return StoresResponse{}, fmt.Errorf("could not reorder stores: %w", err)
	}
	defer tx.Rollback()
	existing, err := c.loadStoreIDsTx(ctx, tx, scope)
	if err != nil {
		return StoresResponse{}, err
	}
	if len(normalized) == 0 {
		if len(existing) != 0 {
			return StoresResponse{}, invalid("Choose at least one store.", "storeIds")
		}
		if err := tx.Commit(); err != nil {
			return StoresResponse{}, fmt.Errorf("could not reorder stores: %w", err)
		}
		return c.List(ctx, scope, chk)
	}
	existingSet := make(map[string]struct{}, len(existing))
	for _, id := range existing {
		existingSet[id] = struct{}{}
	}
	for _, id := range normalized {
		if _, ok := existingSet[id]; !ok {
			return StoresResponse{}, notFound()
		}
	}
	if len(existing) != len(normalized) {
		return StoresResponse{}, conflict("Someone else just changed this. Refresh and try again.")
	}
	for pos, id := range normalized {
		res, err := tx.ExecContext(ctx, `
			UPDATE stores SET position = ?, updated_at = ? WHERE id = ? AND household_id = ?`,
			pos, c.now(), id, scope.HouseholdID())
		if err != nil {
			return StoresResponse{}, fmt.Errorf("could not reorder stores: %w", err)
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return StoresResponse{}, notFound()
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return StoresResponse{}, fmt.Errorf("could not reorder stores: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return StoresResponse{}, fmt.Errorf("could not reorder stores: %w", err)
	}
	return c.List(ctx, scope, chk)
}

// SetDefault sets or clears the household default store.
func (c *Catalog) SetDefault(ctx context.Context, scope tenant.Scope, storeID *string, chk CheckingContext) (StoresResponse, error) {
	if err := scope.Require(); err != nil {
		return StoresResponse{}, err
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
	}
	defer tx.Rollback()
	if storeID == nil || strings.TrimSpace(*storeID) == "" {
		if err := householdsettings.Delete(ctx, tx, scope, settingDefaultStoreID); err != nil {
			return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
		}
	} else {
		id := strings.TrimSpace(*storeID)
		var one int
		if err := tx.QueryRowContext(ctx, `
			SELECT 1 FROM stores WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&one); err != nil {
			if err == sql.ErrNoRows {
				return StoresResponse{}, notFound()
			}
			return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
		}
		if err := householdsettings.Set(ctx, tx, scope, settingDefaultStoreID, id); err != nil {
			return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
		}
	}
	if err := changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList); err != nil {
		return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return StoresResponse{}, fmt.Errorf("could not set the default store: %w", err)
	}
	return c.List(ctx, scope, chk)
}

// RemovalPreview describes delete impact for one store.
func (c *Catalog) RemovalPreview(ctx context.Context, scope tenant.Scope, id string) (RemovalPreview, error) {
	if err := scope.Require(); err != nil {
		return RemovalPreview{}, err
	}
	row, err := c.getStoreRow(ctx, scope, id)
	if err != nil {
		return RemovalPreview{}, err
	}
	return c.buildRemovalPreview(ctx, scope, row)
}

// Delete removes a store and related rows; trips are kept.
func (c *Catalog) Delete(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	row, err := c.getStoreRow(ctx, scope, id)
	if err != nil {
		return err
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	defer tx.Rollback()
	if err := c.deleteStoreTx(ctx, tx, scope, id, row.position); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	return nil
}

func (c *Catalog) deleteStoreTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, id string, position int) error {
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM product_stores WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM group_stores WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM store_availability WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM store_checks WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE shopping_list_items SET run_store_id = NULL
		WHERE household_id = ? AND run_store_id = ?`,
		scope.HouseholdID(), id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	if err := householdsettings.DeleteIfValue(ctx, tx, scope, settingDefaultStoreID, id); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	res, err := tx.ExecContext(ctx, `
		DELETE FROM stores WHERE id = ? AND household_id = ?`, id, scope.HouseholdID())
	if err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return notFound()
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE stores SET position = position - 1, updated_at = ?
		WHERE household_id = ? AND position > ?`,
		c.now(), scope.HouseholdID(), position); err != nil {
		return fmt.Errorf("could not remove the store: %w", err)
	}
	return changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList)
}

type storeRow struct {
	id            string
	name          string
	nameKey       string
	kind          string
	linked        *string
	locationID    *string
	locationChain *string
	position      int
}

func (c *Catalog) getStoreRow(ctx context.Context, scope tenant.Scope, id string) (storeRow, error) {
	return getStoreRow(ctx, c.db, scope, id)
}

func getStoreRow(ctx context.Context, q rowQuerier, scope tenant.Scope, id string) (storeRow, error) {
	var row storeRow
	var linked, locID, locChain sql.NullString
	err := q.QueryRowContext(ctx, `
		SELECT id, name, name_key, kind, linked_provider, location_id, location_chain, position
		FROM stores WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(
		&row.id, &row.name, &row.nameKey, &row.kind, &linked, &locID, &locChain, &row.position)
	if err == sql.ErrNoRows {
		return storeRow{}, notFound()
	}
	if err != nil {
		return storeRow{}, fmt.Errorf("could not load the store: %w", err)
	}
	row.linked = nullStr(linked)
	row.locationID = nullStr(locID)
	row.locationChain = nullStr(locChain)
	return row, nil
}

func (c *Catalog) getStore(ctx context.Context, scope tenant.Scope, id string) (Store, error) {
	stores, err := c.loadStores(ctx, scope)
	if err != nil {
		return Store{}, err
	}
	for _, st := range stores {
		if st.ID == id {
			return st, nil
		}
	}
	return Store{}, notFound()
}

func (c *Catalog) loadStores(ctx context.Context, scope tenant.Scope) ([]Store, error) {
	rows, err := c.db.QueryContext(ctx, `
		SELECT id, name, kind, linked_provider, location_id, location_chain, position
		FROM stores WHERE household_id = ? ORDER BY position`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not list stores: %w", err)
	}
	defer rows.Close()
	var out []Store
	for rows.Next() {
		var st Store
		var linked, locID, locChain sql.NullString
		if err := rows.Scan(&st.ID, &st.Name, &st.Kind, &linked, &locID, &locChain, &st.Position); err != nil {
			return nil, fmt.Errorf("could not list stores: %w", err)
		}
		st.LinkedProvider = nullStr(linked)
		st.LocationID = nullStr(locID)
		st.LocationChain = nullStr(locChain)
		out = append(out, st)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not list stores: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("could not list stores: %w", err)
	}
	for i := range out {
		check, err := loadCheck(ctx, c.db, scope, out[i].ID)
		if err != nil {
			return nil, fmt.Errorf("could not list stores: %w", err)
		}
		out[i].Check = check
	}
	return out, nil
}

type queryRower interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func (c *Catalog) loadStoreIDs(ctx context.Context, scope tenant.Scope) ([]string, error) {
	return c.loadStoreIDsTx(ctx, c.db, scope)
}

func (c *Catalog) loadStoreIDsTx(ctx context.Context, q queryRower, scope tenant.Scope) ([]string, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id FROM stores WHERE household_id = ? ORDER BY position`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not list stores: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (c *Catalog) readDefaultStoreID(ctx context.Context, scope tenant.Scope) (*string, error) {
	var raw string
	err := c.db.QueryRowContext(ctx, `
		SELECT value FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), settingDefaultStoreID).Scan(&raw)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("could not read the default store: %w", err)
	}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	return &raw, nil
}

func nullStr(n sql.NullString) *string {
	if !n.Valid || strings.TrimSpace(n.String) == "" {
		return nil
	}
	s := strings.TrimSpace(n.String)
	return &s
}

func trimPtr(p *string) *string {
	if p == nil {
		return nil
	}
	s := strings.TrimSpace(*p)
	if s == "" {
		return nil
	}
	return &s
}

func ptrEqual(a, b *string) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func loadCheck(ctx context.Context, db *sql.DB, scope tenant.Scope, storeID string) (*StoreCheck, error) {
	var st StoreCheck
	var finished, failure sql.NullString
	err := db.QueryRowContext(ctx, `
		SELECT state, started_at, finished_at, checked_count, found_count, total_count, failure
		FROM store_checks WHERE household_id = ? AND store_id = ?`,
		scope.HouseholdID(), storeID).Scan(
		&st.State, &st.StartedAt, &finished, &st.Checked, &st.Found, &st.Total, &failure)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	st.FinishedAt = nullStr(finished)
	st.Failure = nullStr(failure)
	return &st, nil
}

// ClearAvailabilityTx removes every store availability row and every store
// check for the household inside tx.
func ClearAvailabilityTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM store_availability WHERE household_id = ?`, scope.HouseholdID()); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM store_checks WHERE household_id = ?`, scope.HouseholdID())
	return err
}
