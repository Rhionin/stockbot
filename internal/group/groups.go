// Package group stores product groups and picks which member to buy.
package group

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/diagnostic"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
	"modernc.org/sqlite"
)

const (
	settingRule = "default_group_rule"

	codeInvalid  = "invalid"
	codeMissing  = "missing"
	codeConflict = "conflict"
	codeTarget   = "target"

	// CodeAmountUnavailable and CodeUnitsMismatch refuse a total by size the
	// members can't add up. Blockers names the members.
	CodeAmountUnavailable = "amount_unavailable"
	CodeUnitsMismatch     = "units_mismatch"

	targetRequiredMessage    = "Choose what this group should keep on hand. These products already have their own supply setting."
	amountUnavailableMessage = "A total by size can't be counted for this group. Some products have no size, or mix weight and volume."
	unitsMismatchMessage     = "That unit doesn't match these products' sizes."

	// SQLITE_CONSTRAINT_UNIQUE. Two creates can both pass the name check,
	// and the losing insert of the name hits this code.
	sqliteConstraintUnique = 2067
)

// Error is a problem the household can act on.
type Error struct {
	Code     string
	Msg      string
	Field    string
	Members  []OverrideNotice
	Blockers []Blocker
	// Joining is whether a total by size can be counted for the products
	// being grouped, and its unit. Set only on a target decision.
	Joining *JoinAmount
}

// JoinAmount says whether the join prompt can offer a total by size.
type JoinAmount struct {
	Available bool
	Unit      *string
}

func (e *Error) Error() string { return e.Msg }

// OverrideNotice is one product that already has its own supply setting.
// Quantity is how many units that setting keeps on hand.
// Amount is that count in ounces or fluid ounces, and Dimension is mass or
// volume, only when the unit size is known. A count with no size is not an
// amount a group target can store.
type OverrideNotice struct {
	ProductID    string   `json:"productId"`
	Name         string   `json:"name"`
	WindowMonths *int     `json:"windowMonths,omitempty"`
	Quantity     *int     `json:"quantity,omitempty"`
	Amount       *float64 `json:"amount,omitempty"`
	Dimension    string   `json:"dimension,omitempty"`
}

// TargetInput is a group target from a request.
// A nil pointer means the caller did not send a target.
// Clear inherits the account window. Quantity is ounces or fluid ounces, and
// its unit comes from the members' sizes; a Dimension that disagrees is
// refused. Items is a count of units on hand across every member.
// ExpectedVersion, when set, must match the group's current Version.
type TargetInput struct {
	Clear           bool
	Window          *int
	Items           *int
	Quantity        *float64
	Dimension       string
	ExpectedVersion string
}

// Group is one named set of products.
type Group struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Rule            string    `json:"rule" tstype:"GroupRule"`
	RuleConfirmed   bool      `json:"ruleConfirmed"`
	PinnedProductID string    `json:"pinnedProductId,omitempty"`
	WindowMonths    *int      `json:"windowMonths,omitempty"`
	Quantity        *float64  `json:"quantity,omitempty"`
	Dimension       string    `json:"dimension,omitempty" tstype:"NetDimension"`
	Members         []Member  `json:"members"`
	RunningLow      bool      `json:"runningLow"`
	Target          *Goal     `json:"target"`
	AmountAvailable bool      `json:"amountAvailable"`
	AmountUnit      *string   `json:"amountUnit" tstype:"'oz' | 'fl oz' | null"`
	AmountBlockers  []Blocker `json:"amountBlockers"`
	Version         string    `json:"version"`

	hasQuantity  bool
	quantityBase float64
	goalItems    int
}

// BuyTarget converts the stored target. accountMonths is used when the group has none.
func (g Group) BuyTarget(accountMonths int) BuyTarget {
	if g.goalItems > 0 {
		return BuyTarget{Items: g.goalItems}
	}
	if g.hasQuantity {
		return BuyTarget{HasQuantity: true, Base: g.quantityBase, Dimension: g.Dimension}
	}
	months := accountMonths
	if g.WindowMonths != nil {
		months = *g.WindowMonths
	}
	return BuyTarget{WindowMonths: months}
}

// IsLow reports whether this group would buy something today.
// A month window with no measured rate is not low.
func (g Group) IsLow(accountMonths int) bool {
	if len(g.Members) == 0 {
		return false
	}
	picked, err := Pick(Kind(g.Rule), Input{Members: g.Members, PinnedProductID: g.PinnedProductID})
	if err != nil || picked.ProductID == "" {
		return false
	}
	buy, _ := BuyCount(g.BuyTarget(accountMonths), g.Members, picked.ProductID, UsageRate{})
	return buy > 0
}

// Suggestion is one stored inbox card. Generation is separate.
type Suggestion struct {
	ID              string             `json:"id"`
	Kind            string             `json:"kind" tstype:"SuggestionKind"`
	Title           string             `json:"title"`
	ProposedRule    string             `json:"proposedRule,omitempty"`
	PinnedProductID string             `json:"pinnedProductId,omitempty"`
	ExistingGroupID string             `json:"existingGroupId,omitempty"`
	Status          string             `json:"status"`
	Members         []SuggestionMember `json:"members"`
}

// SuggestionMember is one product on a card.
// Picture, brand, size, and barcode are copied from the product we already
// have. Empty fields stay empty so the page does not invent them.
type SuggestionMember struct {
	ProductID     string   `json:"productId"`
	Name          string   `json:"name"`
	Included      bool     `json:"included"`
	Caution       string   `json:"caution"`
	ImageURL      string   `json:"imageUrl,omitempty"`
	Brand         string   `json:"brand,omitempty"`
	Variety       string   `json:"variety,omitempty"`
	Category      string   `json:"category,omitempty"`
	UnitOfMeasure string   `json:"unitOfMeasure,omitempty"`
	NetAmount     *float64 `json:"netAmount,omitempty"`
	NetUnit       string   `json:"netUnit,omitempty" tstype:"'oz' | 'fl oz'"`
	PackCount     *int     `json:"packCount,omitempty"`
	Barcodes      []string `json:"barcodes,omitempty"`
}

type stockHinter interface {
	PublishHint(householdID, kind string)
}

// Groups is the household's product groups.
type Groups struct {
	db    *sql.DB
	read  *sql.DB
	hints stockHinter
}

// WithReader sends the list, hint and suggestion-card reads to a read-only
// pool. Every write, and the suggestion refresh, stays on the writer.
func (g *Groups) WithReader(read *sql.DB) *Groups {
	if read != g.db {
		g.read = read
	}
	return g
}

func (g *Groups) reader() *sql.DB {
	if g.read != nil {
		return g.read
	}
	return g.db
}

// NewGroups returns a group store for db.
func NewGroups(db *sql.DB) *Groups {
	return &Groups{db: db}
}

// SetHints publishes a stock hint after a group write commits.
func (g *Groups) SetHints(h stockHinter) {
	if g != nil {
		g.hints = h
	}
}

func (g *Groups) noteStock(household string) {
	if g != nil && g.hints != nil && household != "" {
		g.hints.PublishHint(household, "stock")
	}
}

func (g *Groups) commitStock(ctx context.Context, tx *sql.Tx, household string) error {
	if err := changes.Bump(ctx, tx, household, changes.ScopeStock); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	g.noteStock(household)
	return nil
}

type querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func invalid(msg string) error  { return &Error{Code: codeInvalid, Msg: msg} }
func missing(msg string) error  { return &Error{Code: codeMissing, Msg: msg} }
func conflict(msg string) error { return &Error{Code: codeConflict, Msg: msg} }

// ValidateTarget checks a target the caller sent.
// A nil input means they sent no target, which is allowed.
func ValidateTarget(in *TargetInput) error {
	if in == nil {
		return nil
	}
	set := 0
	if in.Clear {
		set++
	}
	if in.Window != nil {
		set++
	}
	if in.Items != nil {
		set++
	}
	if in.Quantity != nil {
		set++
	}
	if set != 1 {
		return invalid("Choose a window, a quantity, or clearing the target.")
	}
	if in.Items != nil && (*in.Items < 1 || *in.Items > 999) {
		return &Error{Code: codeInvalid, Field: "value", Msg: "The number of items has to be a whole number from 1 to 999."}
	}
	if in.Window != nil && (*in.Window < 0 || *in.Window > 12) {
		return invalid("The supply window has to be between 0 and 12 months.")
	}
	if in.Quantity != nil {
		q := *in.Quantity
		if math.IsNaN(q) || math.IsInf(q, 0) || q <= 0 || q > 999 {
			return invalid("The quantity has to be more than zero and at most 999 ounces.")
		}
	}
	if in.Dimension != "" && in.Dimension != product.DimensionMass && in.Dimension != product.DimensionVolume {
		return invalid("Say whether that amount is weight or volume.")
	}
	return nil
}

// List returns every group, with members. It reads the groups and all their
// members in two queries however many groups there are.
func (g *Groups) List(ctx context.Context, scope tenant.Scope) ([]Group, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := g.reader().QueryContext(ctx, groupSelect+`
		FROM product_groups WHERE household_id = ? ORDER BY name, id`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not load groups: %w", err)
	}
	defer rows.Close()
	out := []Group{}
	for rows.Next() {
		view, err := scanGroup(rows)
		if err != nil {
			return nil, fmt.Errorf("could not load groups: %w", err)
		}
		out = append(out, view)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load groups: %w", err)
	}
	if len(out) == 0 {
		return out, nil
	}
	members, err := loadMembersByGroup(ctx, scope, g.reader())
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Members = members[out[i].ID]
		if out[i].Members == nil {
			out[i].Members = []Member{}
		}
		out[i].describe()
	}
	return out, nil
}

// Get returns one group.
func (g *Groups) Get(ctx context.Context, scope tenant.Scope, id string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	return g.load(ctx, scope, g.db, id)
}

// Create inserts a group. productIDs may be empty.
// A nil target leaves the account window, unless a product already has its own supply setting.
func (g *Groups) Create(ctx context.Context, scope tenant.Scope, name string, productIDs []string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	// BEGIN IMMEDIATE waits out a reserved lock held by someone else.
	// A duplicate name is a conflict the caller can fix, and a reader can
	// see it while that lock is held, so the answer does not have to wait.
	// insertGroup checks again inside the write transaction.
	if err := g.preflightName(ctx, scope, name); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the group: %w", err)
	}
	defer tx.Rollback()
	id, err := createInTx(ctx, scope, tx, name, productIDs, target)
	if err != nil {
		return Group{}, err
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// Rename changes the group's name.
func (g *Groups) Rename(ctx context.Context, scope tenant.Scope, id, name string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	key, err := nameKey(name)
	if err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, err
	}
	if err := ensureNameFree(ctx, scope, tx, key, id); err != nil {
		return Group{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE product_groups SET name = ?, name_key = ? WHERE id = ? AND household_id = ?`, strings.TrimSpace(name), key, id, scope.HouseholdID()); err != nil {
		if taken := nameConflict(err); taken != nil {
			return Group{}, taken
		}
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not rename the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// Delete removes a group and its members.
func (g *Groups) Delete(ctx context.Context, scope tenant.Scope, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not delete the group: %w", err)
	}
	return nil
}

// AddMembers puts products in the group.
// fromGroupID moves them out of that group. Without it, a product already in a group is refused.
func (g *Groups) AddMembers(ctx context.Context, scope tenant.Scope, id string, productIDs []string, fromGroupID string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	ids := dedupe(productIDs)
	if len(ids) == 0 {
		return Group{}, invalid("Pick at least one product.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, err
	}
	if err := addMembersInTx(ctx, scope, tx, id, ids, fromGroupID, target); err != nil {
		return Group{}, err
	}
	if err := g.reconcileOpenSuggestions(ctx, scope, tx); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// RemoveMember takes one product out. The last member deletes the group.
// Removing the pinned product clears the pin.
func (g *Groups) RemoveMember(ctx context.Context, scope tenant.Scope, id, productID string) (Group, bool, error) {
	if err := scope.Require(); err != nil {
		return Group{}, false, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	if err := ensureGroup(ctx, scope, tx, id); err != nil {
		return Group{}, false, err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE group_id = ? AND product_id = ? AND household_id = ?`, id, productID, scope.HouseholdID())
	if err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Group{}, false, missing("That product is not in this group.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET pinned_product_id = NULL, rule_confirmed = 0
		WHERE id = ? AND pinned_product_id = ? AND household_id = ?`, id, productID, scope.HouseholdID()); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	var left int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM product_group_members WHERE group_id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&left); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	if left == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()); err != nil {
			return Group{}, false, fmt.Errorf("could not update the group: %w", err)
		}
		if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
			return Group{}, false, fmt.Errorf("could not update the group: %w", err)
		}
		return Group{}, true, nil
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, false, fmt.Errorf("could not update the group: %w", err)
	}
	view, err := g.load(ctx, scope, g.db, id)
	return view, false, err
}

// SetRule saves the rule. A non-empty pin must be a current member.
// A nil pin keeps the pin already stored. confirm records that the sheet was saved.
func (g *Groups) SetRule(ctx context.Context, scope tenant.Scope, id, rule string, pin *string, confirm bool) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if !Valid(rule) {
		return Group{}, invalid("Pick one of the rules.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	defer tx.Rollback()
	view, err := g.load(ctx, scope, tx, id)
	if err != nil {
		return Group{}, err
	}
	next := view.PinnedProductID
	if pin != nil {
		next = *pin
	}
	if next != "" {
		if _, ok := memberByID(view.Members, next); !ok {
			return Group{}, invalid("Star a product that is in this group.")
		}
	}
	confirmed := 0
	if confirm {
		confirmed = 1
	}
	var pinVal any
	if next != "" {
		pinVal = next
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET rule = ?, pinned_product_id = ?, rule_confirmed = ?
		WHERE id = ? AND household_id = ?`, rule, pinVal, confirmed, id, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the rule: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// SetMemberRestock keeps a product in the group and out of every shopping rule.
// noRestock false puts it back in the rotation. The declaration is an item
// target of 0, the same store every other don't-restock action uses.
func (g *Groups) SetMemberRestock(ctx context.Context, scope tenant.Scope, groupID, productID string, noRestock bool) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ensureGroup(ctx, scope, g.db, groupID); err != nil {
		return Group{}, err
	}
	var exists int
	err := g.db.QueryRowContext(ctx, `
		SELECT 1 FROM product_group_members WHERE group_id = ? AND product_id = ? AND household_id = ?`, groupID, productID, scope.HouseholdID()).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return Group{}, missing("That product is not in this group.")
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	defer tx.Rollback()
	itemID, err := ensureHouseholdItem(ctx, scope, tx, productID)
	if err != nil {
		return Group{}, err
	}
	if noRestock {
		_, err = tx.ExecContext(ctx, `
			INSERT INTO item_targets (household_id, item_id, kind, value)
			VALUES (?, ?, 'months', 0)
			ON CONFLICT (household_id, item_id) DO UPDATE SET kind = 'months', value = 0`,
			scope.HouseholdID(), itemID)
	} else {
		_, err = tx.ExecContext(ctx, `
			DELETE FROM item_targets WHERE household_id = ? AND item_id = ? AND value = 0`,
			scope.HouseholdID(), itemID)
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not update the group: %w", err)
	}
	return g.load(ctx, scope, g.db, groupID)
}

func ensureHouseholdItem(ctx context.Context, scope tenant.Scope, q querier, productID string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var id string
	err := q.QueryRowContext(ctx, `
		SELECT id FROM items WHERE household_id = ? AND product_id = ?`, scope.HouseholdID(), productID).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("could not update the group: %w", err)
	}
	id = uuid.NewString()
	if _, err := q.ExecContext(ctx, `
		INSERT INTO items (id, household_id, user_id, product_id) VALUES (?, ?, ?, ?)`, id, scope.HouseholdID(), scope.HouseholdID(), productID); err != nil {
		return "", fmt.Errorf("could not update the group: %w", err)
	}
	return id, nil
}

// SetTarget saves the group's target and does not change member supply settings.
func (g *Groups) SetTarget(ctx context.Context, scope tenant.Scope, id string, target *TargetInput) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if target == nil {
		return Group{}, invalid("Choose a window, a quantity, or clearing the target.")
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not save the target: %w", err)
	}
	defer tx.Rollback()
	view, err := g.load(ctx, scope, tx, id)
	if err != nil {
		return Group{}, err
	}
	if target.ExpectedVersion != "" && target.ExpectedVersion != view.Version {
		return Group{}, conflict("Someone else changed this group's goal. Check it and try again.")
	}
	if err := applyTarget(ctx, scope, tx, id, target); err != nil {
		return Group{}, err
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not save the target: %w", err)
	}
	return g.load(ctx, scope, g.db, id)
}

// MemberGroupID returns the group a product belongs to.
// An empty id means the product is not in a group.
func (g *Groups) MemberGroupID(ctx context.Context, scope tenant.Scope, productID string) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var id string
	err := g.db.QueryRowContext(ctx, `
		SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, productID, scope.HouseholdID()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("could not check the group: %w", err)
	}
	return id, nil
}

// MemberGroup is the id and name of the group a product belongs to, or empty strings.
func (g *Groups) MemberGroup(ctx context.Context, scope tenant.Scope, productID string) (string, string, error) {
	if err := scope.Require(); err != nil {
		return "", "", err
	}
	var id, name string
	err := g.db.QueryRowContext(ctx, `
		SELECT g.id, g.name FROM product_group_members m
		JOIN product_groups g ON g.id = m.group_id AND g.household_id = m.household_id
		WHERE m.product_id = ? AND m.household_id = ?`, productID, scope.HouseholdID()).Scan(&id, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("could not check the group: %w", err)
	}
	return id, name, nil
}

// DefaultRule is this household's rule. A missing setting means same as what ran out.
func (g *Groups) DefaultRule(ctx context.Context, scope tenant.Scope) (Kind, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	return readDefault(ctx, scope, g.db)
}

// SetDefaultRule stores this household's rule.
func (g *Groups) SetDefaultRule(ctx context.Context, scope tenant.Scope, rule string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if !Valid(rule) {
		return invalid("Pick one of the rules.")
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)
		ON CONFLICT(household_id, key) DO UPDATE SET value = excluded.value`,
		scope.HouseholdID(), settingRule, rule); err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not save the default rule: %w", err)
	}
	return nil
}

// ListSuggestions refreshes look-alike and same-need cards, then returns the open ones.
func (g *Groups) ListSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if err := g.RefreshSuggestions(ctx, scope); err != nil {
		return nil, err
	}
	return g.listOpenSuggestions(ctx, scope)
}

func (g *Groups) listOpenSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	reconcile := diagnostic.Start(ctx, diagnostic.GroupSuggestionsReconcile)
	if err := reconcile.End(g.reconcile(ctx, scope)); err != nil {
		return nil, err
	}
	load := diagnostic.Start(ctx, diagnostic.GroupSuggestionsLoad)
	out, err := g.loadOpenSuggestions(ctx, scope)
	if err := load.End(err); err != nil {
		return nil, err
	}
	members := diagnostic.Start(ctx, diagnostic.GroupSuggestionsMembers)
	if err := members.End(g.populateSuggestionMembers(ctx, scope, out)); err != nil {
		return nil, err
	}
	return out, nil
}

func (g *Groups) loadOpenSuggestions(ctx context.Context, scope tenant.Scope) ([]Suggestion, error) {
	rows, err := g.reader().QueryContext(ctx, `
		SELECT id, kind, title, proposed_rule, pinned_product_id, existing_group_id, status
		FROM group_suggestions
		WHERE household_id = ? AND status = 'open'
		ORDER BY created_at, id`, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	var out []Suggestion
	for rows.Next() {
		s, err := scanSuggestion(rows)
		if err != nil {
			return nil, fmt.Errorf("could not load suggestions: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	if out == nil {
		out = []Suggestion{}
	}
	return out, nil
}

func (g *Groups) populateSuggestionMembers(ctx context.Context, scope tenant.Scope, out []Suggestion) error {
	ids := make([]string, len(out))
	for i := range out {
		ids[i] = out[i].ID
	}
	byID, err := suggestionMembersFor(ctx, scope, g.reader(), ids)
	if err != nil {
		return err
	}
	for i := range out {
		members := byID[out[i].ID]
		if members == nil {
			members = []SuggestionMember{}
		}
		for j := range members {
			members[j].Brand = memberBrand(members[j].Name, out[i].Title)
			members[j].Variety = memberVariety(members[j].Name)
		}
		out[i].Members = members
	}
	return nil
}

// Accept creates a group or adds to the card's existing group.
// A nil productIDs uses the checked rows. Pairs between a checked product and an
// unchecked one are dismissed. The card stays open when a target is still required.
func (g *Groups) Accept(ctx context.Context, scope tenant.Scope, suggestionID string, productIDs []string, target *TargetInput, name string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	if err := ValidateTarget(target); err != nil {
		return Group{}, err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	defer tx.Rollback()
	s, err := loadSuggestion(ctx, scope, tx, suggestionID)
	if err != nil {
		return Group{}, err
	}
	if s.Status != "open" {
		return Group{}, conflict("That suggestion is already settled.")
	}
	members, err := suggestionMembers(ctx, scope, tx, suggestionID)
	if err != nil {
		return Group{}, err
	}
	included, excluded, err := chooseIncluded(members, productIDs)
	if err != nil {
		return Group{}, err
	}
	title := s.Title
	if strings.TrimSpace(name) != "" {
		title = name
	}
	existingID := s.ExistingGroupID
	if existingID != "" {
		if err := ensureGroup(ctx, scope, tx, existingID); err != nil {
			var ge *Error
			if errors.As(err, &ge) && ge.Code == codeMissing {
				existingID = ""
			} else {
				return Group{}, err
			}
		}
	}
	if existingID == "" {
		byName, err := groupIDByTitle(ctx, scope, tx, title)
		if err != nil {
			return Group{}, err
		}
		existingID = byName
	}
	var groupID string
	if existingID != "" {
		if err := addMembersInTx(ctx, scope, tx, existingID, included, "", target); err != nil {
			return Group{}, err
		}
		groupID = existingID
	} else {
		rule := string(KindSameAsRanOut)
		if Valid(s.ProposedRule) {
			rule = s.ProposedRule
		} else {
			def, err := readDefault(ctx, scope, tx)
			if err != nil {
				return Group{}, err
			}
			rule = string(def)
		}
		pin := ""
		if s.PinnedProductID != "" && contains(included, s.PinnedProductID) {
			pin = s.PinnedProductID
		}
		groupID, err = insertGroup(ctx, scope, tx, title, rule, pin, included, target)
		if err != nil {
			return Group{}, err
		}
	}
	if err := dismissPairs(ctx, scope, tx, excluded, included); err != nil {
		return Group{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE group_suggestions SET status = 'accepted', existing_group_id = ?, title = ?
		WHERE id = ? AND household_id = ?`, groupID, title, suggestionID, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	if err := g.commitStock(ctx, tx, scope.HouseholdID()); err != nil {
		return Group{}, fmt.Errorf("could not accept the suggestion: %w", err)
	}
	return g.load(ctx, scope, g.db, groupID)
}

// Dismiss marks every pair in the card and closes it.
func (g *Groups) Dismiss(ctx context.Context, scope tenant.Scope, suggestionID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("could not dismiss the suggestion: %w", err)
	}
	defer tx.Rollback()
	s, err := loadSuggestion(ctx, scope, tx, suggestionID)
	if err != nil {
		return err
	}
	if s.Status != "open" {
		return conflict("That suggestion is already settled.")
	}
	members, err := suggestionMembers(ctx, scope, tx, suggestionID)
	if err != nil {
		return err
	}
	ids := make([]string, len(members))
	for i, m := range members {
		ids[i] = m.ProductID
	}
	if err := dismissPairs(ctx, scope, tx, ids, ids); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE group_suggestions SET status = 'dismissed' WHERE id = ? AND household_id = ?`, suggestionID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not dismiss the suggestion: %w", err)
	}
	return g.commitStock(ctx, tx, scope.HouseholdID())
}

// Skip leaves the card open.
func (g *Groups) Skip(ctx context.Context, scope tenant.Scope, suggestionID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := loadSuggestion(ctx, scope, g.db, suggestionID)
	return err
}

// DealsFor returns sales for the household items of these products.
func (g *Groups) DealsFor(ctx context.Context, scope tenant.Scope, productIDs []string) ([]shopping.Deal, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	ids := dedupe(productIDs)
	if len(ids) == 0 {
		return nil, nil
	}
	query := `
		SELECT d.item_id, d.price_cents, d.regular_price_cents, d.label, d.source, d.updated_at
		FROM item_deals d
		JOIN items i ON i.id = d.item_id AND i.household_id = d.household_id
		WHERE d.household_id = ? AND i.household_id = ? AND i.product_id IN (` + placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+2)
	args = append(args, scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := g.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("could not load sales: %w", err)
	}
	defer rows.Close()
	var deals []shopping.Deal
	for rows.Next() {
		var deal shopping.Deal
		var price, regular sql.NullInt64
		if err := rows.Scan(&deal.ItemID, &price, &regular, &deal.Label, &deal.Source, &deal.NotedAt); err != nil {
			return nil, fmt.Errorf("could not load sales: %w", err)
		}
		if price.Valid {
			n := int(price.Int64)
			deal.PriceCents = &n
		}
		if regular.Valid {
			n := int(regular.Int64)
			deal.RegularPriceCents = &n
		}
		deals = append(deals, deal)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load sales: %w", err)
	}
	return deals, nil
}

func createInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, name string, productIDs []string, target *TargetInput) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	rule, err := readDefault(ctx, scope, tx)
	if err != nil {
		return "", err
	}
	return insertGroup(ctx, scope, tx, name, string(rule), "", dedupe(productIDs), target)
}

func insertGroup(ctx context.Context, scope tenant.Scope, tx *sql.Tx, name, rule, pin string, productIDs []string, target *TargetInput) (string, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	key, err := nameKey(name)
	if err != nil {
		return "", err
	}
	if !Valid(rule) {
		return "", invalid("Pick one of the rules.")
	}
	if err := ensureNameFree(ctx, scope, tx, key, ""); err != nil {
		return "", err
	}
	ids := dedupe(productIDs)
	if err := ensureProducts(ctx, tx, ids); err != nil {
		return "", err
	}
	if err := ensureJoinable(ctx, scope, tx, ids, "", ""); err != nil {
		return "", err
	}
	if err := requireTargetOrNone(ctx, scope, tx, ids, ids, target); err != nil {
		return "", err
	}
	id := uuid.NewString()
	var pinVal any
	if pin != "" {
		pinVal = pin
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule, pinned_product_id)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		id, scope.HouseholdID(), scope.HouseholdID(), strings.TrimSpace(name), key, rule, pinVal); err != nil {
		if taken := nameConflict(err); taken != nil {
			return "", taken
		}
		return "", fmt.Errorf("could not save the group: %w", err)
	}
	for _, productID := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, id); err != nil {
			return "", fmt.Errorf("could not save the group: %w", err)
		}
	}
	if target != nil {
		if err := applyTarget(ctx, scope, tx, id, target); err != nil {
			return "", err
		}
		if err := deleteOverrides(ctx, scope, tx, ids); err != nil {
			return "", err
		}
	}
	return id, nil
}

func addMembersInTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, groupID string, productIDs []string, fromGroupID string, target *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	ids := dedupe(productIDs)
	if err := ensureProducts(ctx, tx, ids); err != nil {
		return err
	}
	joining, err := classifyJoining(ctx, scope, tx, groupID, ids, fromGroupID)
	if err != nil {
		return err
	}
	current, err := memberIDsOf(ctx, scope, tx, groupID)
	if err != nil {
		return err
	}
	if err := requireTargetOrNone(ctx, scope, tx, joining, dedupe(append(current, joining...)), target); err != nil {
		return err
	}
	for _, productID := range joining {
		if err := moveMember(ctx, scope, tx, groupID, productID, fromGroupID); err != nil {
			return err
		}
	}
	if target != nil {
		if err := applyTarget(ctx, scope, tx, groupID, target); err != nil {
			return err
		}
		if err := deleteOverrides(ctx, scope, tx, joining); err != nil {
			return err
		}
	}
	return nil
}

func moveMember(ctx context.Context, scope tenant.Scope, tx *sql.Tx, dest, productID, fromGroupID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var current sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, productID, scope.HouseholdID()).Scan(&current)
	if errors.Is(err, sql.ErrNoRows) {
		if fromGroupID != "" {
			return invalid("That product is not in the group you named.")
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, dest); err != nil {
			return fmt.Errorf("could not update the group: %w", err)
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if current.String == dest {
		return nil
	}
	if fromGroupID == "" || current.String != fromGroupID {
		return conflict("That product is already in another group.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET pinned_product_id = NULL, rule_confirmed = 0
		WHERE id = ? AND pinned_product_id = ? AND household_id = ?`, fromGroupID, productID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_group_members WHERE product_id = ? AND group_id = ? AND household_id = ?`, productID, fromGroupID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO product_group_members (household_id, product_id, group_id) VALUES (?, ?, ?)`, scope.HouseholdID(), productID, dest); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	var left int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM product_group_members WHERE group_id = ? AND household_id = ?`, fromGroupID, scope.HouseholdID()).Scan(&left); err != nil {
		return fmt.Errorf("could not update the group: %w", err)
	}
	if left == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM product_groups WHERE id = ? AND household_id = ?`, fromGroupID, scope.HouseholdID()); err != nil {
			return fmt.Errorf("could not update the group: %w", err)
		}
	}
	return nil
}

func classifyJoining(ctx context.Context, scope tenant.Scope, tx *sql.Tx, dest string, ids []string, fromGroupID string) ([]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if fromGroupID != "" {
		if err := ensureGroup(ctx, scope, tx, fromGroupID); err != nil {
			return nil, err
		}
	}
	var joining []string
	for _, id := range ids {
		var current sql.NullString
		err := tx.QueryRowContext(ctx, `SELECT group_id FROM product_group_members WHERE product_id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			if fromGroupID != "" {
				return nil, invalid("That product is not in the group you named.")
			}
			joining = append(joining, id)
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("could not update the group: %w", err)
		}
		if current.String == dest {
			continue
		}
		if fromGroupID == "" || current.String != fromGroupID {
			return nil, conflict("That product is already in another group.")
		}
		joining = append(joining, id)
	}
	return joining, nil
}

func ensureJoinable(ctx context.Context, scope tenant.Scope, tx *sql.Tx, ids []string, dest, fromGroupID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := classifyJoining(ctx, scope, tx, dest, ids, fromGroupID)
	return err
}

// requireTargetOrNone asks for a goal when a joining product has its own
// target. The amount offer is judged on combined, the full set the goal covers.
func requireTargetOrNone(ctx context.Context, scope tenant.Scope, q querier, joining, combined []string, target *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if target != nil || len(joining) == 0 {
		return nil
	}
	notices, err := overrideNotices(ctx, scope, q, joining)
	if err != nil {
		return err
	}
	if len(notices) == 0 {
		return nil
	}
	members, err := productMembers(ctx, scope, q, combined)
	if err != nil {
		return err
	}
	available, dim, _ := AmountAvailability(members)
	join := &JoinAmount{Available: available}
	if available {
		join.Unit = strPtr(unitFor(dim))
	}
	return &Error{Code: codeTarget, Msg: targetRequiredMessage, Members: notices, Joining: join}
}

// productMembers reads the sizes, stock and don't-restock flag of products
// that are not in a group yet, so a join can say whether a total adds up.
func productMembers(ctx context.Context, scope tenant.Scope, q querier, ids []string) ([]Member, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	args := []any{household, household, household, household, household}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := q.QueryContext(ctx, `
		SELECT p.id, `+product.DisplayNameSQL("p")+`, p.net_base_value, COALESCE(p.net_dimension, ''),
		       (SELECT COUNT(*) FROM items i
		         CROSS JOIN item_instances ii ON ii.item_id = i.id AND ii.household_id = i.household_id
		         WHERE i.product_id = p.id AND i.household_id = ? AND ii.household_id = ? AND ii.removed_at IS NULL),
		       COALESCE((
		         SELECT 1 FROM item_targets t
		         JOIN items it ON it.id = t.item_id AND it.household_id = t.household_id
		         WHERE it.product_id = p.id AND it.household_id = ? AND t.household_id = ? AND t.value = 0
		         LIMIT 1
		       ), 0)
		FROM products p
		WHERE p.id IN (`+placeholders(len(ids))+`)
		ORDER BY p.id`, args...)
	if err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		var m Member
		var net sql.NullFloat64
		var noRestock int
		if err := rows.Scan(&m.ProductID, &m.Name, &net, &m.Dimension, &m.OnHand, &noRestock); err != nil {
			return nil, fmt.Errorf("could not read supply settings: %w", err)
		}
		if net.Valid {
			v := net.Float64
			m.NetBase = &v
		}
		m.NoRestock = noRestock != 0
		out = append(out, m)
	}
	return out, rows.Err()
}

func overrideNotices(ctx context.Context, scope tenant.Scope, q querier, ids []string) ([]OverrideNotice, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	query := `
		SELECT i.product_id, ` + product.DisplayNameSQL("p") + `,
			CASE WHEN t.kind = 'months' THEN t.value END,
			CASE WHEN t.kind = 'amount' THEN t.value END,
			p.net_base_value, COALESCE(p.net_dimension, '')
		FROM item_targets t
		JOIN items i ON i.id = t.item_id AND i.household_id = t.household_id
		JOIN products p ON p.id = i.product_id
		WHERE t.household_id = ? AND i.household_id = ? AND t.value > 0 AND i.product_id IN (` + placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+3)
	args = append(args, scope.HouseholdID(), scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	defer rows.Close()
	var notices []OverrideNotice
	for rows.Next() {
		var n OverrideNotice
		var window, qty sql.NullFloat64
		var net sql.NullFloat64
		var dim string
		if err := rows.Scan(&n.ProductID, &n.Name, &window, &qty, &net, &dim); err != nil {
			return nil, fmt.Errorf("could not read supply settings: %w", err)
		}
		if window.Valid && window.Float64 > 0 {
			v := int(math.Round(window.Float64))
			n.WindowMonths = &v
		}
		if qty.Valid && qty.Float64 > 0 {
			count := int(math.Round(qty.Float64))
			n.Quantity = &count
			if net.Valid && net.Float64 > 0 && count > 0 {
				if ounces, _, ok := product.DisplayNetSize(net.Float64*float64(count), dim); ok {
					n.Amount = &ounces
					n.Dimension = dim
				}
			}
		}
		notices = append(notices, n)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not read supply settings: %w", err)
	}
	sort.Slice(notices, func(i, j int) bool { return notices[i].ProductID < notices[j].ProductID })
	return notices, nil
}

func deleteOverrides(ctx context.Context, scope tenant.Scope, tx *sql.Tx, ids []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	query := `DELETE FROM supply_overrides WHERE household_id = ? AND product_id IN (` + placeholders(len(ids)) + `)`
	args := make([]any, 0, len(ids)+1)
	args = append(args, scope.HouseholdID())
	for _, id := range ids {
		args = append(args, id)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("could not update supply settings: %w", err)
	}
	itemQuery := `DELETE FROM item_targets WHERE household_id = ? AND value > 0 AND item_id IN (
		SELECT id FROM items WHERE household_id = ? AND product_id IN (` + placeholders(len(ids)) + `))`
	itemArgs := make([]any, 0, len(ids)+2)
	itemArgs = append(itemArgs, scope.HouseholdID(), scope.HouseholdID())
	for _, id := range ids {
		itemArgs = append(itemArgs, id)
	}
	if _, err := tx.ExecContext(ctx, itemQuery, itemArgs...); err != nil {
		return fmt.Errorf("could not update supply settings: %w", err)
	}
	return nil
}

func applyTarget(ctx context.Context, scope tenant.Scope, tx *sql.Tx, groupID string, in *TargetInput) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if in == nil {
		return nil
	}
	if err := ValidateTarget(in); err != nil {
		return err
	}
	if in.Clear {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = NULL, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = NULL
			WHERE id = ? AND household_id = ?`, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	if in.Window != nil {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = ?, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = NULL
			WHERE id = ? AND household_id = ?`, *in.Window, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	if in.Items != nil {
		_, err := tx.ExecContext(ctx, `
			UPDATE product_groups
			SET window_months = NULL, quantity_base_value = NULL, quantity_dimension = NULL, goal_items = ?
			WHERE id = ? AND household_id = ?`, *in.Items, groupID, scope.HouseholdID())
		if err != nil {
			return fmt.Errorf("could not save the target: %w", err)
		}
		return nil
	}
	members, err := loadMembers(ctx, scope, tx, groupID)
	if err != nil {
		return err
	}
	dim, err := amountDimension(members, in.Dimension)
	if err != nil {
		return err
	}
	base, _, err := product.BaseFromAmount(*in.Quantity, unitFor(dim))
	if err != nil {
		return invalid("The quantity has to be more than zero and at most 999 ounces.")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE product_groups
		SET window_months = NULL, quantity_base_value = ?, quantity_dimension = ?, goal_items = NULL
		WHERE id = ? AND household_id = ?`, base, dim, groupID, scope.HouseholdID()); err != nil {
		return fmt.Errorf("could not save the target: %w", err)
	}
	return nil
}

// amountDimension is the unit a total by size is stored in, derived from the
// members. It never falls back to weight. A requested dimension that
// disagrees with the members is refused.
func amountDimension(members []Member, requested string) (string, error) {
	available, dim, blockers := AmountAvailability(members)
	if !available {
		return "", &Error{Code: CodeAmountUnavailable, Msg: amountUnavailableMessage, Blockers: blockers}
	}
	if requested != "" && requested != dim {
		_, conflicting := AmountStatus(requested, members)
		return "", &Error{Code: CodeUnitsMismatch, Msg: unitsMismatchMessage, Blockers: conflicting}
	}
	return dim, nil
}

func unitFor(dim string) string {
	if dim == product.DimensionVolume {
		return "fl oz"
	}
	return "oz"
}

const groupSelect = `SELECT id, name, rule, rule_confirmed, pinned_product_id, window_months, quantity_base_value, quantity_dimension, goal_items`

type rowScanner interface{ Scan(dest ...any) error }

func scanGroup(row rowScanner) (Group, error) {
	var view Group
	var pin, dim sql.NullString
	var window, goalItems sql.NullInt64
	var qty sql.NullFloat64
	var confirmed int
	if err := row.Scan(&view.ID, &view.Name, &view.Rule, &confirmed, &pin, &window, &qty, &dim, &goalItems); err != nil {
		return Group{}, err
	}
	view.RuleConfirmed = confirmed != 0
	if pin.Valid {
		view.PinnedProductID = pin.String
	}
	if window.Valid {
		n := int(window.Int64)
		view.WindowMonths = &n
	}
	if qty.Valid && dim.Valid {
		view.hasQuantity = true
		view.quantityBase = qty.Float64
		view.Dimension = dim.String
		if amount, _, ok := product.DisplayNetSize(qty.Float64, dim.String); ok {
			view.Quantity = &amount
		}
	}
	if goalItems.Valid {
		view.goalItems = int(goalItems.Int64)
	}
	view.Version = goalVersion(window, qty, dim, goalItems)
	return view, nil
}

func (g *Groups) load(ctx context.Context, scope tenant.Scope, q querier, id string) (Group, error) {
	if err := scope.Require(); err != nil {
		return Group{}, err
	}
	view, err := scanGroup(q.QueryRowContext(ctx, groupSelect+`
		FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()))
	if errors.Is(err, sql.ErrNoRows) {
		return Group{}, missing("That group is not here.")
	}
	if err != nil {
		return Group{}, fmt.Errorf("could not load the group: %w", err)
	}
	members, err := loadMembers(ctx, scope, q, id)
	if err != nil {
		return Group{}, err
	}
	view.Members = members
	view.describe()
	return view, nil
}

// goalVersion changes only when the goal changes.
func goalVersion(window sql.NullInt64, qty sql.NullFloat64, dim sql.NullString, items sql.NullInt64) string {
	raw := fmt.Sprintf("w=%v:%d q=%v:%g d=%v:%s i=%v:%d", window.Valid, window.Int64, qty.Valid, qty.Float64, dim.Valid, dim.String, items.Valid, items.Int64)
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:8])
}

func loadMembers(ctx context.Context, scope tenant.Scope, q querier, groupID string) ([]Member, error) {
	byGroup, err := queryMembers(ctx, scope, q, groupID)
	if err != nil {
		return nil, err
	}
	members := byGroup[groupID]
	if members == nil {
		members = []Member{}
	}
	return members, nil
}

// loadMembersByGroup reads every group's members for the household at once.
func loadMembersByGroup(ctx context.Context, scope tenant.Scope, q querier) (map[string][]Member, error) {
	return queryMembers(ctx, scope, q, "")
}

// membersQuery loads group members with their stock facts; membersArgs supplies its parameters.
var membersQuery = `
		SELECT m.group_id, m.product_id, ` + product.DisplayNameSQL("p") + `,
		       (SELECT COUNT(*) FROM items i
		         CROSS JOIN item_instances ii ON ii.item_id = i.id AND ii.household_id = i.household_id
		         WHERE i.product_id = m.product_id AND i.household_id = ? AND ii.household_id = ? AND ii.removed_at IS NULL),
		       (SELECT i2.id FROM items i2 WHERE i2.product_id = m.product_id AND i2.household_id = ? LIMIT 1),
		       p.net_base_value, p.net_dimension,
		       (SELECT MAX(c.consumed_at) FROM consumption_events c
		         JOIN items i ON i.id = c.item_id AND i.household_id = c.household_id
		         WHERE i.product_id = m.product_id AND i.household_id = ? AND c.household_id = ?),
		       (SELECT MAX(s.at) FROM stock_in_events s WHERE s.product_id = m.product_id AND s.household_id = ?),
		       COALESCE((
		         SELECT 1 FROM item_targets t
		         JOIN items it ON it.id = t.item_id AND it.household_id = t.household_id
		         WHERE it.product_id = m.product_id AND it.household_id = ? AND t.household_id = ? AND t.value = 0
		         LIMIT 1
		       ), 0)
		FROM product_group_members m
		JOIN products p ON p.id = m.product_id
		WHERE m.household_id = ? AND (? = '' OR m.group_id = ?)
		ORDER BY ` + product.DisplayNameSQL("p") + `, m.product_id`

func membersArgs(household, groupID string) []any {
	return []any{household, household, household, household, household, household, household, household, household, household, groupID, groupID, household}
}

// queryMembers reads members of one group, or of every group when groupID is empty.
func queryMembers(ctx context.Context, scope tenant.Scope, q querier, groupID string) (map[string][]Member, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	household := scope.HouseholdID()
	rows, err := q.QueryContext(ctx, membersQuery, membersArgs(household, groupID)...)
	if err != nil {
		return nil, fmt.Errorf("could not load the group: %w", err)
	}
	defer rows.Close()
	out := map[string][]Member{}
	for rows.Next() {
		var m Member
		var gid string
		var itemID, dim sql.NullString
		var net sql.NullFloat64
		var consumed, stocked sql.NullString
		var noRestock int
		if err := rows.Scan(&gid, &m.ProductID, &m.Name, &m.OnHand, &itemID, &net, &dim, &consumed, &stocked, &noRestock); err != nil {
			return nil, fmt.Errorf("could not load the group: %w", err)
		}
		m.NoRestock = noRestock != 0
		if itemID.Valid && itemID.String != "" {
			id := itemID.String
			m.ItemID = &id
		}
		if net.Valid {
			v := net.Float64
			m.NetBase = &v
		}
		if dim.Valid {
			m.Dimension = dim.String
		}
		if consumed.Valid {
			m.LastConsumedAt = parseDBTime(consumed.String)
		}
		if stocked.Valid {
			m.LastStockedAt = parseDBTime(stocked.String)
		}
		out[gid] = append(out[gid], m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load the group: %w", err)
	}
	return out, nil
}

func ensureGroup(ctx context.Context, scope tenant.Scope, q querier, id string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var found string
	err := q.QueryRowContext(ctx, `SELECT id FROM product_groups WHERE id = ? AND household_id = ?`, id, scope.HouseholdID()).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return missing("That group is not here.")
	}
	if err != nil {
		return fmt.Errorf("could not load the group: %w", err)
	}
	return nil
}

func ensureProducts(ctx context.Context, q querier, ids []string) error {
	for _, id := range ids {
		var found string
		err := q.QueryRowContext(ctx, `SELECT id FROM products WHERE id = ?`, id).Scan(&found)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid("That product is not in the pantry.")
		}
		if err != nil {
			return fmt.Errorf("could not save the group: %w", err)
		}
	}
	return nil
}

func (g *Groups) preflightName(ctx context.Context, scope tenant.Scope, name string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	key, err := nameKey(name)
	if err != nil {
		return err
	}
	tx, err := g.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("could not save the group: %w", err)
	}
	defer tx.Rollback()
	return ensureNameFree(ctx, scope, tx, key, "")
}

// nameConflict reports a duplicate group name. Only SQLITE_CONSTRAINT_UNIQUE
// (2067) is that conflict. Other constraint codes, such as a foreign key
// (787) or NOT NULL (1299), stay server errors.
func nameConflict(err error) error {
	var driverErr *sqlite.Error
	if !errors.As(err, &driverErr) || driverErr.Code() != sqliteConstraintUnique {
		return nil
	}
	return conflict("A group with that name already exists.")
}

func ensureNameFree(ctx context.Context, scope tenant.Scope, q querier, key, exceptID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var existing string
	err := q.QueryRowContext(ctx, `SELECT id FROM product_groups WHERE household_id = ? AND name_key = ?`, scope.HouseholdID(), key).Scan(&existing)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("could not save the group: %w", err)
	}
	if existing != exceptID {
		return conflict("A group with that name already exists.")
	}
	return nil
}

func nameKey(name string) (string, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return "", invalid("The group needs a name.")
	}
	return key, nil
}

func readDefault(ctx context.Context, scope tenant.Scope, q querier) (Kind, error) {
	if err := scope.Require(); err != nil {
		return "", err
	}
	var raw string
	err := q.QueryRowContext(ctx, `
		SELECT value FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), settingRule).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return KindSameAsRanOut, nil
	}
	if err != nil {
		return "", fmt.Errorf("could not read the default rule: %w", err)
	}
	if !Valid(raw) {
		return KindSameAsRanOut, nil
	}
	return Kind(raw), nil
}

func memberIDs(members []Member) []string {
	ids := make([]string, len(members))
	for i, m := range members {
		ids[i] = m.ProductID
	}
	return ids
}

func memberIDsOf(ctx context.Context, scope tenant.Scope, q querier, groupID string) ([]string, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `SELECT product_id FROM product_group_members WHERE group_id = ? AND household_id = ? ORDER BY product_id`, groupID, scope.HouseholdID())
	if err != nil {
		return nil, fmt.Errorf("could not update the group: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("could not update the group: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not update the group: %w", err)
	}
	return ids, nil
}

func dedupe(ids []string) []string {
	seen := map[string]struct{}{}
	var out []string
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func contains(ids []string, id string) bool {
	for _, each := range ids {
		if each == id {
			return true
		}
	}
	return false
}

func parseDBTime(s string) time.Time {
	s = strings.TrimSpace(s)
	// time.Time.String appends " m=+…" while a monotonic reading is present.
	// The sqlite driver stores that whole string, and MAX returns it as text.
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

func placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimRight(strings.Repeat("?,", n), ",")
}

func chooseIncluded(members []SuggestionMember, productIDs []string) (included, excluded []string, err error) {
	allowed := map[string]bool{}
	for _, m := range members {
		allowed[m.ProductID] = true
	}
	if productIDs == nil {
		for _, m := range members {
			if m.Included {
				included = append(included, m.ProductID)
			} else {
				excluded = append(excluded, m.ProductID)
			}
		}
	} else {
		for _, id := range dedupe(productIDs) {
			if !allowed[id] {
				return nil, nil, invalid("That product is not on this suggestion.")
			}
			included = append(included, id)
		}
		in := map[string]bool{}
		for _, id := range included {
			in[id] = true
		}
		for _, m := range members {
			if !in[m.ProductID] {
				excluded = append(excluded, m.ProductID)
			}
		}
	}
	if len(included) == 0 {
		return nil, nil, invalid("Pick at least one product.")
	}
	return included, excluded, nil
}

func dismissPairs(ctx context.Context, scope tenant.Scope, tx *sql.Tx, left, right []string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	for _, a := range left {
		for _, b := range right {
			if a == b {
				continue
			}
			lo, hi := a, b
			if lo > hi {
				lo, hi = hi, lo
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO group_suggestion_dismissals (household_id, user_id, product_id_a, product_id_b)
				VALUES (?, ?, ?, ?)
				ON CONFLICT(user_id, product_id_a, product_id_b) DO NOTHING`,
				scope.HouseholdID(), scope.HouseholdID(), lo, hi); err != nil {
				return fmt.Errorf("could not remember that dismissal: %w", err)
			}
		}
	}
	return nil
}

type suggestionRow interface {
	Scan(dest ...any) error
}

func scanSuggestion(row suggestionRow) (Suggestion, error) {
	var s Suggestion
	var rule, pin, existing sql.NullString
	if err := row.Scan(&s.ID, &s.Kind, &s.Title, &rule, &pin, &existing, &s.Status); err != nil {
		return Suggestion{}, err
	}
	if rule.Valid {
		s.ProposedRule = rule.String
	}
	if pin.Valid {
		s.PinnedProductID = pin.String
	}
	if existing.Valid {
		s.ExistingGroupID = existing.String
	}
	s.Members = []SuggestionMember{}
	return s, nil
}

func loadSuggestion(ctx context.Context, scope tenant.Scope, q querier, id string) (Suggestion, error) {
	if err := scope.Require(); err != nil {
		return Suggestion{}, err
	}
	row := q.QueryRowContext(ctx, `
		SELECT id, kind, title, proposed_rule, pinned_product_id, existing_group_id, status
		FROM group_suggestions WHERE id = ? AND household_id = ?`, id, scope.HouseholdID())
	s, err := scanSuggestion(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Suggestion{}, missing("That suggestion is not here.")
	}
	if err != nil {
		return Suggestion{}, fmt.Errorf("could not load suggestions: %w", err)
	}
	return s, nil
}

func suggestionMembers(ctx context.Context, scope tenant.Scope, q querier, id string) ([]SuggestionMember, error) {
	byID, err := suggestionMembersFor(ctx, scope, q, []string{id})
	if err != nil {
		return nil, err
	}
	if members := byID[id]; members != nil {
		return members, nil
	}
	return []SuggestionMember{}, nil
}

// suggestionMembersFor loads the members of several suggestions in two
// queries, so listing the cards does not cost round trips per card.
func suggestionMembersFor(ctx context.Context, scope tenant.Scope, q querier, ids []string) (map[string][]SuggestionMember, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	out := make(map[string][]SuggestionMember, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	holders := make([]string, len(ids))
	args := make([]any, 0, len(ids)+2)
	args = append(args, scope.HouseholdID())
	for i, id := range ids {
		holders[i] = "?"
		args = append(args, id)
	}
	args = append(args, scope.HouseholdID())
	rows, err := q.QueryContext(ctx, `
		SELECT m.suggestion_id, m.product_id, COALESCE(`+product.DisplayNameSQL("p")+`, ''), m.included, m.caution,
		       COALESCE(p.image_url, ''), COALESCE(p.category, ''), COALESCE(p.unit_of_measure, ''),
		       p.net_base_value, COALESCE(p.net_dimension, ''), p.pack_count
		FROM group_suggestion_members m
		LEFT JOIN products p ON p.id = m.product_id
		WHERE m.suggestion_id IN (`+strings.Join(holders, ",")+`) AND m.household_id = ?
		ORDER BY m.suggestion_id, m.product_id`, args...)
	if err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	var members []SuggestionMember
	var owners []string
	for rows.Next() {
		var m SuggestionMember
		var owner string
		var included int
		var net sql.NullFloat64
		var pack sql.NullInt64
		var dimension string
		if err := rows.Scan(&owner, &m.ProductID, &m.Name, &included, &m.Caution,
			&m.ImageURL, &m.Category, &m.UnitOfMeasure, &net, &dimension, &pack); err != nil {
			return nil, fmt.Errorf("could not load suggestions: %w", err)
		}
		m.Included = included != 0
		if net.Valid {
			if amount, unit, ok := product.DisplayNetSize(net.Float64, dimension); ok {
				m.NetAmount = &amount
				m.NetUnit = unit
			}
		}
		if pack.Valid && pack.Int64 > 0 {
			n := int(pack.Int64)
			m.PackCount = &n
		}
		members = append(members, m)
		owners = append(owners, owner)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("could not load suggestions: %w", err)
	}
	if err := attachBarcodes(ctx, scope, q, members); err != nil {
		return nil, err
	}
	for i, m := range members {
		out[owners[i]] = append(out[owners[i]], m)
	}
	return out, nil
}

func attachBarcodes(ctx context.Context, scope tenant.Scope, q querier, members []SuggestionMember) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if len(members) == 0 {
		return nil
	}
	holders := make([]string, 0, len(members))
	args := make([]any, 0, len(members)+1)
	args = append(args, scope.HouseholdID())
	index := make(map[string][]int, len(members))
	for i, member := range members {
		if _, seen := index[member.ProductID]; !seen {
			holders = append(holders, "?")
			args = append(args, member.ProductID)
		}
		index[member.ProductID] = append(index[member.ProductID], i)
	}
	rows, err := q.QueryContext(ctx, `
		SELECT product_id, barcode FROM barcodes
		WHERE household_id = ? AND product_id IN (`+strings.Join(holders, ",")+`)
		ORDER BY barcode`, args...)
	if err != nil {
		return fmt.Errorf("could not load suggestions: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var productID, barcode string
		if err := rows.Scan(&productID, &barcode); err != nil {
			return fmt.Errorf("could not load suggestions: %w", err)
		}
		if barcode == "" {
			continue
		}
		for _, i := range index[productID] {
			members[i].Barcodes = append(members[i].Barcodes, barcode)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("could not load suggestions: %w", err)
	}
	return nil
}

// reconcile closes cards that no longer apply. It runs on the read pool first
// and reaches the writer only when a card has to change.
func (g *Groups) reconcile(ctx context.Context, scope tenant.Scope) error {
	if g.read != nil {
		err := g.onReader(ctx, func(tx *sql.Tx) error { return g.reconcileOpenSuggestions(ctx, scope, tx) })
		if err == nil || !isReadOnlyErr(err) {
			return err
		}
	}
	return g.reconcileOpenSuggestions(ctx, scope, g.db)
}
