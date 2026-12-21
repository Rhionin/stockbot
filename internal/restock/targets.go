package restock

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"

	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

// Queryer is the subset of *sql.DB and *sql.Tx the loader uses.
type Queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// Targets stores household restock targets and categories.
type Targets struct {
	db   *sql.DB
	read *sql.DB
}

// WithReader sends the snapshot's reads to a read-only pool so they do not
// queue behind the single writer. Writes stay on the writer.
func (t *Targets) WithReader(read *sql.DB) *Targets {
	if read != t.db {
		t.read = read
	}
	return t
}

func (t *Targets) reader() *sql.DB {
	if t.read != nil {
		return t.read
	}
	return t.db
}

// NewTargets returns the household restock store.
func NewTargets(db *sql.DB) *Targets {
	return &Targets{db: db}
}

// Membership is a category an item belongs to.
type Membership struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ItemView is one item's resolved target, ready for a screen.
type ItemView struct {
	ItemID    string `json:"itemId"`
	ProductID string `json:"productId"`
	Name      string `json:"name"`
	Unit      string `json:"unit"`
	GroupID   string `json:"groupId,omitempty"`
	GroupName string `json:"groupName,omitempty"`
	// GroupTarget is the goal of the item's group; nil means the group
	// follows the household default described by DefaultKind/DefaultMonths.
	GroupTarget   *GroupGoal   `json:"groupTarget,omitempty"`
	DefaultKind   string       `json:"defaultKind,omitempty"`
	DefaultMonths *int         `json:"defaultMonths,omitempty"`
	Target        Target       `json:"target"`
	Level         Level        `json:"level"`
	LevelName     string       `json:"levelName,omitempty"`
	SourceLabel   string       `json:"sourceLabel"`
	ValueLabel    string       `json:"valueLabel"`
	QuietLine     string       `json:"quietLine,omitempty"`
	RowSource     string       `json:"rowSource"`
	Chain         []ChainCell  `json:"chain"`
	UseAction     string       `json:"useAction,omitempty"`
	UseHint       string       `json:"useHint,omitempty"`
	Categories    []Membership `json:"categories"`
	SetLabel      string       `json:"setLabel"`
	Input         Input        `json:"-"`
}

// CategorySummary is one row of the settings category list.
type CategorySummary struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Items       int     `json:"items"`
	OwnTargets  int     `json:"ownTargets"`
	Target      *Target `json:"target,omitempty"`
	ValueLabel  string  `json:"valueLabel"`
	SourceLabel string  `json:"sourceLabel"`
}

// Snapshot is the household's targets for every screen.
type Snapshot struct {
	Household       Target            `json:"household"`
	HouseholdLabel  string            `json:"householdLabel"`
	AppliesTo       int               `json:"appliesTo"`
	ItemCount       int               `json:"itemCount"`
	Items           []ItemView        `json:"items"`
	Categories      []CategorySummary `json:"categories"`
	NotRestocked    int               `json:"notRestocked"`
	SuggestionCount int               `json:"suggestionCount"`
}

type loadedItem struct {
	view       ItemView
	goalItems  sql.NullInt64
	window     sql.NullInt64
	quantity   sql.NullFloat64
	dimension  string
	categories []CategoryTarget
	memberOf   []Membership
}

// Load reads every item's resolved target for one household.
func Load(ctx context.Context, scope tenant.Scope, q Queryer) (Snapshot, error) {
	if err := scope.Require(); err != nil {
		return Snapshot{}, err
	}
	endLoad := phase(ctx, "restock.load")
	home, err := readHousehold(ctx, scope, q)
	if err != nil {
		endLoad()
		return Snapshot{}, err
	}
	items, err := loadItems(ctx, scope, q)
	if err != nil {
		return Snapshot{}, err
	}
	if err := attachStoredTargets(ctx, scope, q, items); err != nil {
		return Snapshot{}, err
	}
	if err := attachCategories(ctx, scope, q, items); err != nil {
		return Snapshot{}, err
	}
	statuses, err := groupGoalStatuses(ctx, scope, q, items)
	endLoad()
	if err != nil {
		return Snapshot{}, err
	}
	endPlan := phase(ctx, "restock.plan")

	snap := Snapshot{
		Household:      home,
		HouseholdLabel: ValuePhrase(home, false),
		Items:          []ItemView{},
		Categories:     []CategorySummary{},
	}
	byCategory := map[string]*CategorySummary{}
	applies := 0
	for _, item := range items {
		input := Input{Household: home, Categories: item.categories}
		if item.view.GroupID != "" {
			// A grouped item follows its group, then the household, the same
			// as the planner. Categories and member amounts don't apply.
			input.Categories = nil
		}
		if item.goalItems.Valid || item.window.Valid || item.quantity.Valid {
			target := groupTarget(item.goalItems, item.window, item.quantity, item.dimension)
			input.Group = &target
			input.GroupName = item.view.GroupName
		}
		if stored := item.view.Input.Item; stored != nil && (item.view.GroupID == "" || stored.Value == 0) {
			input.Item = stored
		}
		res := Resolve(input)
		view := item.view
		view.Input = input
		view.Target = res.Target
		view.Level = res.Level
		view.LevelName = res.Name
		view.SourceLabel = SourceLabel(res)
		view.ValueLabel = ValuePhrase(res.Target, false)
		view.QuietLine = QuietLine(res)
		view.RowSource = RowSource(res)
		view.Chain = Chain(input, res, unitForAmount(view.Unit, res))
		if label, hint, ok := UseAction(res); ok && res.Level == LevelItem {
			view.UseAction = label
			view.UseHint = hint
		}
		if view.GroupID != "" {
			view.GroupTarget = groupGoalOf(item, statuses[view.GroupID])
			if view.GroupTarget == nil {
				kind, months := GroupDefault(home)
				view.DefaultKind = kind
				view.DefaultMonths = &months
			}
		}
		view.Categories = item.memberOf
		if view.Categories == nil {
			view.Categories = []Membership{}
		}
		view.SetLabel = "Set for this item"
		if res.Level == LevelItem {
			view.SetLabel = "Change"
		}
		if res.Level == LevelHousehold {
			applies++
		}
		if res.Target.Value == 0 {
			snap.NotRestocked++
		}
		snap.Items = append(snap.Items, view)
		for _, member := range item.memberOf {
			summary := byCategory[member.ID]
			if summary == nil {
				summary = &CategorySummary{ID: member.ID, Name: member.Name, SourceLabel: "Household default", ValueLabel: ValuePhrase(home, false)}
				byCategory[member.ID] = summary
			}
			summary.Items++
			if res.Level == LevelItem {
				summary.OwnTargets++
			}
		}
	}
	// items is a map, so restore the query's name order for stable output.
	sort.Slice(snap.Items, func(i, j int) bool {
		if snap.Items[i].Name != snap.Items[j].Name {
			return snap.Items[i].Name < snap.Items[j].Name
		}
		return snap.Items[i].ItemID < snap.Items[j].ItemID
	})
	snap.AppliesTo = applies
	snap.ItemCount = len(snap.Items)
	endPlan()

	endAssemble := phase(ctx, "restock.assemble")
	defer endAssemble()
	categories, err := loadCategoryRows(ctx, scope, q)
	if err != nil {
		return Snapshot{}, err
	}
	for _, row := range categories {
		summary := byCategory[row.ID]
		if summary == nil {
			summary = &CategorySummary{ID: row.ID, Name: row.Name, SourceLabel: "Household default", ValueLabel: ValuePhrase(home, false)}
			byCategory[row.ID] = summary
		}
		summary.Name = row.Name
		if row.Target != nil {
			summary.Target = row.Target
			summary.ValueLabel = ValuePhrase(*row.Target, row.Target.Kind == KindAmount)
			summary.SourceLabel = "Set on category"
		}
		snap.Categories = append(snap.Categories, *summary)
	}
	if snap.Categories == nil {
		snap.Categories = []CategorySummary{}
	}
	cards, err := suggest(ctx, scope, q, snap.Items)
	if err != nil {
		return Snapshot{}, err
	}
	for _, card := range cards {
		snap.SuggestionCount += len(card.Items)
	}
	return snap, nil
}

// Snapshot loads the household view. The first read seeds the starter
// categories when the household has none. Deleting them all is how a
// household opts out; the next read seeds them again only while the table
// is empty.
func (t *Targets) Snapshot(ctx context.Context, scope tenant.Scope) (Snapshot, error) {
	if err := scope.Require(); err != nil {
		return Snapshot{}, err
	}
	if err := t.ensureStarters(ctx, scope); err != nil {
		return Snapshot{}, err
	}
	snap, err := Load(ctx, scope, t.reader())
	if err != nil {
		return Snapshot{}, err
	}
	sort.SliceStable(snap.Categories, func(i, j int) bool {
		left, right := categoryOrder(snap.Categories[i].Name), categoryOrder(snap.Categories[j].Name)
		if left != right {
			return left < right
		}
		return snap.Categories[i].Name < snap.Categories[j].Name
	})
	return snap, nil
}

func (t *Targets) ensureStarters(ctx context.Context, scope tenant.Scope) error {
	if err := scope.Require(); err != nil {
		return err
	}
	var count int
	if err := t.reader().QueryRowContext(ctx, `SELECT COUNT(*) FROM categories WHERE household_id = ?`, scope.HouseholdID()).Scan(&count); err != nil {
		return fmt.Errorf("could not read categories: %w", err)
	}
	if count > 0 {
		return nil
	}
	// One transaction so a canceled request does not leave a partial set of starters.
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, name := range StarterCategories {
		key, err := nameKey(name)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO categories (id, household_id, name, name_key) VALUES (?, ?, ?, ?)`,
			uuid.NewString(), scope.HouseholdID(), name, key)
		if err != nil {
			if strings.Contains(strings.ToLower(err.Error()), "unique") {
				return nil
			}
			return err
		}
	}
	return tx.Commit()
}
