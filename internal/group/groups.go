// Package group stores product groups and picks which member to buy.
package group

import (
	"context"
	"database/sql"
	"math"

	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/product"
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
