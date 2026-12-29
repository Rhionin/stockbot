// Package shopping provides shopping list management functionality.
package shopping

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
)

// ErrItemNotFound is returned when a shopping list item does not exist.
var ErrItemNotFound = errors.New("shopping list item not found")

// GroupChoice is one member a shopper can buy for a group line this trip.
type GroupChoice struct {
	ItemID        string
	ProductID     string
	Name          string
	ImageURL      string
	Brand         string
	NetAmount     *float64
	NetUnit       string
	PackCount     *int
	OnHand        int
	LastStockedAt *time.Time
	Barcodes      []string
}

// ShoppingListItem represents a single entry on a user's shopping list.
type ShoppingListItem struct {
	ID            string
	UserID        string
	ItemID        string
	Quantity      int
	Source        string // "manual" or "auto"
	Note          string
	PurchasedAt   *time.Time
	CreatedAt     time.Time
	GroupID       string
	GroupName     string
	GroupRule     string
	RuleConfirmed bool
	GroupMembers  []GroupChoice
	RunStoreID    *string
}

const shoppingListSelectPrefix = `
	SELECT s.id, s.user_id, s.item_id, s.quantity, s.source, s.purchased_at, s.created_at, s.note,
		COALESCE(s.group_id, ''), COALESCE(g.name, ''), COALESCE(g.rule, ''), COALESCE(g.rule_confirmed, 0)`

const shoppingListSelectSuffix = `
	FROM shopping_list_items s
	LEFT JOIN product_groups g ON g.id = s.group_id AND g.household_id = s.household_id
	WHERE s.household_id = ?`

const shoppingListSelectLegacy = shoppingListSelectPrefix + shoppingListSelectSuffix

const shoppingListSelect = shoppingListSelectPrefix + `,
		s.run_store_id` + shoppingListSelectSuffix

func (s *Store) shoppingListSelect(ctx context.Context) string {
	if s.hasRunStoreColumn(ctx) {
		return shoppingListSelect
	}
	return shoppingListSelectLegacy
}

func (s *Store) hasRunStoreColumn(ctx context.Context) bool {
	if s == nil || s.db == nil {
		return false
	}
	s.runStoreOnce.Do(func() {
		var name string
		err := s.reader().QueryRowContext(ctx, `
			SELECT name FROM pragma_table_info('shopping_list_items') WHERE name = 'run_store_id'`).Scan(&name)
		s.runStoreColumn = err == nil
	})
	return s.runStoreColumn
}

type listHinter interface {
	PublishHint(householdID, kind string)
}

// TripBoundaryFn supplies list_line_changes rows for the new trip after trip_seq advances.
// The transaction is the open EndTrip writer txn; use it for reads to avoid deadlocks.
type TripBoundaryFn func(ctx context.Context, scope tenant.Scope, tripSeq int, tx *sql.Tx) ([]trip.BoundaryChange, error)

// Store provides data access for shopping list items.
type Store struct {
	db             *sql.DB
	read           *sql.DB
	hints          listHinter
	tripBoundary   TripBoundaryFn
	trips          *trip.Maintainer
	runStoreOnce   sync.Once
	runStoreColumn bool
	now            func() time.Time
	// beforeRemoveWrite runs in RemoveItem just before its write transaction opens.
	beforeRemoveWrite func()
}

func (s *Store) clock() time.Time {
	if s.now != nil {
		return s.now().UTC()
	}
	return time.Now().UTC()
}

// SetTripBoundary wires trip-advance list_line_changes from read-time plan (list replan).
func (s *Store) SetTripBoundary(fn TripBoundaryFn) {
	if s != nil {
		s.tripBoundary = fn
	}
}

// SetTrips supplies the trip hooks that skip maintenance and new carts run.
func (s *Store) SetTrips(m *trip.Maintainer) {
	if s != nil {
		s.trips = m
	}
}

// NewStore creates a new Store with the given database connection.
func NewStore(db *sql.DB) *Store {
	return &Store{db: db}
}

// WithReader sends the list's read-only queries to the WAL read pool.
func (s *Store) WithReader(read *sql.DB) *Store {
	if read != s.db {
		s.read = read
	}
	return s
}

func (s *Store) reader() *sql.DB {
	if s.read != nil {
		return s.read
	}
	return s.db
}

// SetHints publishes a list hint after a shopping-list write commits.
func (s *Store) SetHints(h listHinter) {
	if s != nil {
		s.hints = h
	}
}

func (s *Store) noteList(household string) {
	if s != nil && s.hints != nil && household != "" {
		s.hints.PublishHint(household, "list")
	}
}

func (s *Store) commitList(ctx context.Context, tx *sql.Tx, household string) error {
	if err := changes.Bump(ctx, tx, household, changes.ScopeList); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.noteList(household)
	return nil
}

// AddManualItem inserts a new manual shopping list item for the household and item.
func (s *Store) AddManualItem(ctx context.Context, scope tenant.Scope, itemID string, quantity int) (*ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	id := uuid.NewString()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to add shopping list item: %w", err)
	}
	defer tx.Rollback()
	// A hand-added line is a correction. It may name an item the owner had removed.
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM staged_cart_skips WHERE household_id = ? AND item_id = ?`,
		household, itemID,
	); err != nil {
		return nil, fmt.Errorf("failed to add shopping list item: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO shopping_list_items (id, household_id, user_id, item_id, quantity, source)
		 VALUES (?, ?, ?, ?, ?, 'manual')`,
		id, household, household, itemID, quantity,
	); err != nil {
		return nil, fmt.Errorf("failed to add shopping list item: %w", err)
	}
	if err := s.commitList(ctx, tx, household); err != nil {
		return nil, fmt.Errorf("failed to add shopping list item: %w", err)
	}
	return s.getByID(ctx, scope, id)
}

// RemoveItem deletes the shopping list item with the given ID.
// Returns ErrItemNotFound if no such item exists in this household.
func (s *Store) RemoveItem(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	household := scope.HouseholdID()
	if s.beforeRemoveWrite != nil {
		s.beforeRemoveWrite()
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to remove shopping list item: %w", err)
	}
	defer tx.Rollback()
	if err := s.trips.MaintainSkips(ctx, scope, tx, time.Now().UTC()); err != nil {
		return fmt.Errorf("failed to remove shopping list item: %w", err)
	}
	// The line is read inside the write transaction so a purchase that landed
	// just before it is seen here.
	var itemID, source string
	var purchasedAt sql.NullString
	var groupID sql.NullString
	err = tx.QueryRowContext(ctx,
		`SELECT item_id, source, purchased_at, NULLIF(group_id, '') FROM shopping_list_items WHERE id = ? AND household_id = ?`,
		id, household).Scan(&itemID, &source, &purchasedAt, &groupID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrItemNotFound
	}
	if err != nil {
		return fmt.Errorf("failed to remove shopping list item: %w", err)
	}
	// Removing an open auto line keeps it off this trip. Clearing a bought
	// line ends that protection, so the next list may plan the item again.
	if source == "auto" && !purchasedAt.Valid {
		var actor any
		if p, ok := auth.PrincipalFrom(ctx); ok && p.UserID != "" {
			actor = p.UserID
		}
		removedAt := time.Now().UTC().Format(time.RFC3339Nano)
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO staged_cart_skips (household_id, user_id, item_id, group_id, expires_trip, actor_user_id, removed_at)
			 SELECT ?, ?, ?, ?, trip_seq + 1, ?, ?
			 FROM households WHERE id = ?
			 ON CONFLICT(user_id, item_id) DO UPDATE SET
			   group_id = COALESCE(excluded.group_id, staged_cart_skips.group_id),
			   expires_trip = excluded.expires_trip,
			   actor_user_id = excluded.actor_user_id,
			   removed_at = excluded.removed_at`,
			household, household, itemID, groupID, actor, removedAt, household,
		); err != nil {
			return fmt.Errorf("failed to remove shopping list item: %w", err)
		}
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM shopping_list_items WHERE id = ? AND household_id = ?`, id, household)
	if err != nil {
		return fmt.Errorf("failed to remove shopping list item: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to check rows affected: %w", err)
	}
	if n == 0 {
		return ErrItemNotFound
	}
	if err := s.commitList(ctx, tx, household); err != nil {
		return fmt.Errorf("failed to remove shopping list item: %w", err)
	}
	return nil
}

// MarkPurchased sets the purchased_at timestamp on the item to the current time.
// Returns ErrItemNotFound if no such item exists in this household.
// Does not modify any item_instances rows.
func (s *Store) MarkPurchased(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to mark shopping list item as purchased: %w", err)
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		`UPDATE shopping_list_items SET purchased_at = ? WHERE id = ? AND household_id = ?`,
		time.Now().UTC(), id, scope.HouseholdID(),
	)
	if err != nil {
		return fmt.Errorf("failed to mark shopping list item as purchased: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to check rows affected: %w", err)
	}
	if n == 0 {
		return ErrItemNotFound
	}
	if err := s.commitList(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("failed to mark shopping list item as purchased: %w", err)
	}
	return nil
}

// ListManualItems returns all unpurchased manual shopping list items for the household,
// ordered by created_at ascending.
func (s *Store) ListManualItems(ctx context.Context, scope tenant.Scope) ([]ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	withRunStore := s.hasRunStoreColumn(ctx)
	rows, err := s.reader().QueryContext(ctx,
		s.shoppingListSelect(ctx)+`
		 AND s.source = 'manual' AND s.purchased_at IS NULL
		 ORDER BY s.created_at ASC`,
		scope.HouseholdID(),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to list shopping list items: %w", err)
	}
	defer rows.Close()

	var items []ShoppingListItem
	for rows.Next() {
		item, err := scanShoppingListItem(rows, withRunStore)
		if err != nil {
			return nil, fmt.Errorf("failed to read shopping list item: %w", err)
		}
		items = append(items, *item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate shopping list items: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("failed to list shopping list items: %w", err)
	}
	return s.fillGroupMembers(ctx, scope, items)
}

// ListPurchasedAuto returns purchased auto rows still on the staged cart (status=1 items[]).
func (s *Store) ListPurchasedAuto(ctx context.Context, scope tenant.Scope) ([]ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	withRunStore := s.hasRunStoreColumn(ctx)
	rows, err := s.reader().QueryContext(ctx,
		s.shoppingListSelect(ctx)+`
		 AND s.source = 'auto' AND s.purchased_at IS NOT NULL
		 ORDER BY s.created_at ASC`,
		scope.HouseholdID(),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to list purchased auto rows: %w", err)
	}
	defer rows.Close()
	var items []ShoppingListItem
	for rows.Next() {
		item, err := scanShoppingListItem(rows, withRunStore)
		if err != nil {
			return nil, fmt.Errorf("failed to read shopping list item: %w", err)
		}
		items = append(items, *item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate shopping list items: %w", err)
	}
	return s.fillGroupMembers(ctx, scope, items)
}

// ListUnpurchased returns every unpurchased shopping list row for the household,
// manual and derived. Callers that need one row per pantry item prefer a
// manual row when both exist.
func (s *Store) ListUnpurchased(ctx context.Context, scope tenant.Scope) ([]ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	withRunStore := s.hasRunStoreColumn(ctx)
	rows, err := s.reader().QueryContext(ctx,
		s.shoppingListSelect(ctx)+`
		 AND s.purchased_at IS NULL
		 ORDER BY s.created_at ASC`,
		scope.HouseholdID(),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to list shopping list items: %w", err)
	}
	defer rows.Close()

	var items []ShoppingListItem
	for rows.Next() {
		item, err := scanShoppingListItem(rows, withRunStore)
		if err != nil {
			return nil, fmt.Errorf("failed to read shopping list item: %w", err)
		}
		items = append(items, *item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to iterate shopping list items: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("failed to list shopping list items: %w", err)
	}
	return s.fillGroupMembers(ctx, scope, items)
}

// GetItemByID retrieves a single shopping list item by its ID.
// Returns nil if no such item exists in this household.
func (s *Store) GetItemByID(ctx context.Context, scope tenant.Scope, id string) (*ShoppingListItem, error) {
	return s.getByID(ctx, scope, id)
}

// getByID retrieves a single shopping list item by its ID.
func (s *Store) getByID(ctx context.Context, scope tenant.Scope, id string) (*ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	withRunStore := s.hasRunStoreColumn(ctx)
	row := s.db.QueryRowContext(ctx, s.shoppingListSelect(ctx)+` AND s.id = ?`, scope.HouseholdID(), id)
	item, err := scanShoppingListItem(row, withRunStore)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get shopping list item: %w", err)
	}
	filled, err := s.fillGroupMembers(ctx, scope, []ShoppingListItem{*item})
	if err != nil {
		return nil, err
	}
	return &filled[0], nil
}

// scanner is a common interface for *sql.Row and *sql.Rows.
type scanner interface {
	Scan(dest ...interface{}) error
}

// scanShoppingListItem scans a row into a ShoppingListItem.
func scanShoppingListItem(row scanner, withRunStore bool) (*ShoppingListItem, error) {
	var item ShoppingListItem
	var purchasedAt sql.NullTime

	var confirmed int
	var runStore sql.NullString
	var err error
	if withRunStore {
		err = row.Scan(
			&item.ID,
			&item.UserID,
			&item.ItemID,
			&item.Quantity,
			&item.Source,
			&purchasedAt,
			&item.CreatedAt,
			&item.Note,
			&item.GroupID,
			&item.GroupName,
			&item.GroupRule,
			&confirmed,
			&runStore,
		)
	} else {
		err = row.Scan(
			&item.ID,
			&item.UserID,
			&item.ItemID,
			&item.Quantity,
			&item.Source,
			&purchasedAt,
			&item.CreatedAt,
			&item.Note,
			&item.GroupID,
			&item.GroupName,
			&item.GroupRule,
			&confirmed,
		)
	}
	if err != nil {
		return nil, err
	}

	if purchasedAt.Valid {
		item.PurchasedAt = &purchasedAt.Time
	}
	item.RuleConfirmed = confirmed != 0
	if withRunStore {
		item.RunStoreID = nullStringPtr(runStore)
	}
	return &item, nil
}

func nullStringPtr(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	s := n.String
	return &s
}

// Adjustment holds a shopping list entry adjustment for a provider.
type Adjustment struct {
	EntryID     string
	ProviderID  string
	Quantity    int // 0-999
	CreatedAt   time.Time
	ActorUserID *string
	SetAt       *time.Time
	ExpiresTrip *int
}

// SetAdjustment sets the adjustment quantity for one entry and provider.
// Validates quantity is in range 0-999.
func (s *Store) SetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string, quantity int) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if quantity < 0 || quantity > 999 {
		return fmt.Errorf("adjustment quantity must be 0-999, got %d", quantity)
	}
	item, err := s.getByID(ctx, scope, entryID)
	if err != nil {
		return err
	}
	if item == nil {
		return ErrItemNotFound
	}
	household := scope.HouseholdID()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var actor any
	if p, ok := auth.PrincipalFrom(ctx); ok && p.UserID != "" {
		actor = p.UserID
	}
	setAt := s.clock().Format(time.RFC3339Nano)
	_, err = tx.ExecContext(ctx, `
		INSERT INTO shopping_list_entry_adjustments
		  (household_id, entry_id, provider_id, quantity, actor_user_id, set_at, expires_trip)
		SELECT ?, ?, ?, ?, ?, ?, CASE WHEN ? = 0 THEN trip_seq + 1 ELSE NULL END
		FROM households WHERE id = ?
		ON CONFLICT(entry_id, provider_id) DO UPDATE SET
		  quantity = excluded.quantity,
		  actor_user_id = excluded.actor_user_id,
		  set_at = excluded.set_at,
		  expires_trip = excluded.expires_trip
		WHERE shopping_list_entry_adjustments.household_id = excluded.household_id`,
		household, entryID, providerID, quantity, actor, setAt, quantity, household)
	if err != nil {
		return err
	}
	// A per-store quantity rides on the line and is not an edit: the planner
	// still refreshes the line and removes it once stock covers it.
	return s.commitList(ctx, tx, household)
}

// GetAdjustment returns the adjustment for one entry and provider, or (nil, nil) if not found.
func (s *Store) GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*Adjustment, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	var adj Adjustment
	var actor sql.NullString
	var setAt sql.NullString
	var expires sql.NullInt64
	err := s.reader().QueryRowContext(ctx, `
		SELECT a.entry_id, a.provider_id, a.quantity, a.updated_at,
		       a.actor_user_id, a.set_at, a.expires_trip
		FROM shopping_list_entry_adjustments a
		JOIN households h ON h.id = a.household_id
		WHERE a.household_id = ? AND a.entry_id = ? AND a.provider_id = ?
		  AND `+ActiveAdjustmentSQL,
		scope.HouseholdID(), entryID, providerID).Scan(
		&adj.EntryID, &adj.ProviderID, &adj.Quantity, &adj.CreatedAt,
		&actor, &setAt, &expires,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get adjustment: %w", err)
	}
	if actor.Valid && actor.String != "" {
		s := actor.String
		adj.ActorUserID = &s
	}
	if setAt.Valid && setAt.String != "" {
		if t, perr := time.Parse(time.RFC3339Nano, setAt.String); perr == nil {
			adj.SetAt = &t
		} else if t, perr := trip.ParseTime(setAt.String); perr == nil {
			adj.SetAt = &t
		}
	}
	if expires.Valid {
		n := int(expires.Int64)
		adj.ExpiresTrip = &n
	}
	return &adj, nil
}

// ClearAdjustmentTx clears the adjustment for one entry and provider inside an existing transaction.
// This must be called in the same transaction as ledger reset.
func (s *Store) ClearAdjustmentTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, entryID, providerID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM shopping_list_entry_adjustments WHERE household_id = ? AND entry_id = ? AND provider_id = ?`,
		scope.HouseholdID(), entryID, providerID); err != nil {
		return err
	}
	return changes.Bump(ctx, tx, scope.HouseholdID(), changes.ScopeList)
}

// ErrNotGroupLine means the shopping line was not planned for a product group.
var ErrNotGroupLine = errors.New("That shopping line is not a group.")

// ErrNotGroupMember means the chosen product is not in the line's group.
var ErrNotGroupMember = errors.New("Choose a product in this group.")

// SwapAutoLine keeps this trip's line on a different member of the same group.
// The edit lasts until the trip advances: fills keep the chosen product and
// refresh the quantity, and drop the line once the group needs nothing.
func (s *Store) SwapAutoLine(ctx context.Context, scope tenant.Scope, lineID, itemID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	item, err := s.getByID(ctx, scope, lineID)
	if err != nil {
		return err
	}
	if item == nil {
		return ErrItemNotFound
	}
	if item.Source != "auto" || item.GroupID == "" {
		return ErrNotGroupLine
	}
	household := scope.HouseholdID()
	var n int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM product_group_members m
		JOIN items i ON i.product_id = m.product_id AND i.household_id = m.household_id
		WHERE m.household_id = ? AND m.group_id = ? AND i.id = ?`,
		household, item.GroupID, itemID,
	).Scan(&n); err != nil {
		return fmt.Errorf("could not change the product on this line: %w", err)
	}
	if n == 0 {
		return ErrNotGroupMember
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not change the product on this line: %w", err)
	}
	defer tx.Rollback()
	var actor any
	if p, ok := auth.PrincipalFrom(ctx); ok && p.UserID != "" {
		actor = p.UserID
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE shopping_list_items
		SET item_id = ?, touched = 1,
		    touched_expires_trip = (SELECT trip_seq + 1 FROM households WHERE id = ?),
		    touched_by_user_id = ?, touched_at = ?
		WHERE id = ? AND household_id = ?`,
		itemID, household, actor, time.Now().UTC().Format(time.RFC3339Nano), lineID, household,
	); err != nil {
		return fmt.Errorf("could not change the product on this line: %w", err)
	}
	if err := s.commitList(ctx, tx, household); err != nil {
		return fmt.Errorf("could not change the product on this line: %w", err)
	}
	return nil
}

// ItemGroups maps each pantry item to its product group, when it has one.
func (s *Store) ItemGroups(ctx context.Context, scope tenant.Scope) (map[string]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT i.id, m.group_id
		FROM items i
		JOIN product_group_members m ON m.product_id = i.product_id AND m.household_id = i.household_id
		JOIN product_groups g ON g.id = m.group_id AND g.household_id = i.household_id
		WHERE i.household_id = ?`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not read product groups: %w", err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var itemID, groupID string
		if err := rows.Scan(&itemID, &groupID); err != nil {
			return nil, fmt.Errorf("could not read product groups: %w", err)
		}
		out[itemID] = groupID
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read product groups: %w", err)
	}
	return out, nil
}

// groupMembersQuery lists every group member with its live count and last stock-in; its parameters are all the household id.
var groupMembersQuery = `
		SELECT m.group_id, i.id, p.id, ` + product.DisplayNameSQL("p") + `,
		       p.image_url, ` + product.BrandSQL("p") + `,
		       p.net_base_value, p.net_dimension, p.pack_count,
		       (SELECT COUNT(*) FROM items i3
		         CROSS JOIN item_instances ii ON ii.item_id = i3.id AND ii.household_id = i3.household_id
		         WHERE i3.product_id = m.product_id AND i3.household_id = ? AND ii.household_id = ? AND ii.removed_at IS NULL),
		       (SELECT MAX(s.at) FROM stock_in_events s WHERE s.product_id = m.product_id AND s.household_id = ?)
		FROM product_group_members m
		JOIN product_groups g ON g.id = m.group_id AND g.household_id = m.household_id
		JOIN items i ON i.product_id = m.product_id AND i.household_id = m.household_id
		JOIN products p ON p.id = m.product_id
		WHERE m.household_id = ?
		ORDER BY ` + product.DisplayNameSQL("p") + `, i.id`

const groupMembersParams = 7

func repeatHousehold(id string, n int) []any {
	out := make([]any, n)
	for i := range out {
		out[i] = id
	}
	return out
}

func (s *Store) fillGroupMembers(ctx context.Context, scope tenant.Scope, items []ShoppingListItem) ([]ShoppingListItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	needed := false
	for _, item := range items {
		if item.GroupID != "" {
			needed = true
			break
		}
	}
	if !needed {
		return items, nil
	}
	household := scope.HouseholdID()
	rows, err := s.reader().QueryContext(ctx, groupMembersQuery, repeatHousehold(household, groupMembersParams)...)
	if err != nil {
		return nil, fmt.Errorf("could not read product groups: %w", err)
	}
	defer rows.Close()
	choices := map[string][]GroupChoice{}
	var flat []GroupChoice
	for rows.Next() {
		var groupID string
		var choice GroupChoice
		var imageURL, brand sql.NullString
		var net sql.NullFloat64
		var pack sql.NullInt64
		var dimension sql.NullString
		var stocked sql.NullString
		if err := rows.Scan(&groupID, &choice.ItemID, &choice.ProductID, &choice.Name,
			&imageURL, &brand, &net, &dimension, &pack, &choice.OnHand, &stocked); err != nil {
			return nil, fmt.Errorf("could not read product groups: %w", err)
		}
		if imageURL.Valid {
			choice.ImageURL = product.SafeImageURL(imageURL.String)
		}
		if brand.Valid {
			choice.Brand = strings.TrimSpace(brand.String)
		}
		if net.Valid && dimension.Valid {
			if amount, unit, ok := product.DisplayNetSize(net.Float64, dimension.String); ok {
				choice.NetAmount = &amount
				choice.NetUnit = unit
			}
		}
		if pack.Valid && pack.Int64 > 0 {
			n := int(pack.Int64)
			choice.PackCount = &n
		}
		if stocked.Valid {
			ts := parseGroupStockedAt(stocked.String)
			if !ts.IsZero() {
				choice.LastStockedAt = &ts
			}
		}
		choices[groupID] = append(choices[groupID], choice)
		flat = append(flat, choice)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read product groups: %w", err)
	}
	if err := attachGroupBarcodes(ctx, scope, s.db, flat); err != nil {
		return nil, err
	}
	barcodesByItem := make(map[string][]string, len(flat))
	for _, member := range flat {
		if len(member.Barcodes) > 0 {
			barcodesByItem[member.ItemID] = member.Barcodes
		}
	}
	for gi := range choices {
		for mi := range choices[gi] {
			if codes, ok := barcodesByItem[choices[gi][mi].ItemID]; ok {
				choices[gi][mi].Barcodes = codes
			}
		}
	}
	for i := range items {
		if items[i].GroupID == "" {
			continue
		}
		items[i].GroupMembers = choices[items[i].GroupID]
		if items[i].GroupMembers == nil {
			items[i].GroupMembers = []GroupChoice{}
		}
	}
	return items, nil
}

func attachGroupBarcodes(ctx context.Context, scope tenant.Scope, db *sql.DB, members []GroupChoice) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(members) == 0 {
		return nil
	}
	seen := map[string]struct{}{}
	var productIDs []string
	for _, member := range members {
		if _, ok := seen[member.ProductID]; ok {
			continue
		}
		seen[member.ProductID] = struct{}{}
		productIDs = append(productIDs, member.ProductID)
	}
	holders := make([]string, len(productIDs))
	args := make([]any, 0, len(productIDs)+1)
	args = append(args, scope.HouseholdID())
	for i, id := range productIDs {
		holders[i] = "?"
		args = append(args, id)
	}
	rows, err := db.QueryContext(ctx, `
		SELECT product_id, barcode FROM barcodes
		WHERE household_id = ? AND product_id IN (`+strings.Join(holders, ",")+`)
		ORDER BY barcode`, args...)
	if err != nil {
		return fmt.Errorf("could not read product groups: %w", err)
	}
	defer rows.Close()
	barcodes := map[string][]string{}
	for rows.Next() {
		var productID, barcode string
		if err := rows.Scan(&productID, &barcode); err != nil {
			return fmt.Errorf("could not read product groups: %w", err)
		}
		if barcode == "" {
			continue
		}
		barcodes[productID] = append(barcodes[productID], barcode)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("could not read product groups: %w", err)
	}
	for i := range members {
		if codes := barcodes[members[i].ProductID]; len(codes) > 0 {
			members[i].Barcodes = codes
		}
	}
	return nil
}

func parseGroupStockedAt(s string) time.Time {
	s = strings.TrimSpace(s)
	if i := strings.Index(s, " m="); i >= 0 {
		s = s[:i]
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02 15:04:05.999999999Z07:00",
		"2006-01-02 15:04:05Z07:00",
		"2006-01-02 15:04:05.999999999",
		"2006-01-02 15:04:05 -0700 MST",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05Z",
	}
	for _, layout := range layouts {
		if parsed, err := time.Parse(layout, s); err == nil {
			return parsed.UTC()
		}
	}
	if parsed, err := time.Parse(time.RFC3339Nano, strings.Replace(s, " ", "T", 1)); err == nil {
		return parsed.UTC()
	}
	return time.Time{}
}

// RemoveAdjustment removes the adjustment for one entry and provider.
func (s *Store) RemoveAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM shopping_list_entry_adjustments WHERE household_id = ? AND entry_id = ? AND provider_id = ?`,
		scope.HouseholdID(), entryID, providerID); err != nil {
		return err
	}
	return s.commitList(ctx, tx, scope.HouseholdID())
}
