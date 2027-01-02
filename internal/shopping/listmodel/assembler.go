package listmodel

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/attention"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/httpx"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// CartRestartAfter is how long after its first send a Kroger cart stays open;
// the next send after that starts a new one, even if the cart was topped up in
// between. The owner wants a fresh cart at least once a week: by then the
// earlier lines have almost certainly been checked out or expired, and topping
// up would send only the difference to a cart that no longer holds them. A
// put-away burst restarts the cart sooner.
const CartRestartAfter = 7 * 24 * time.Hour

// DrainTimeout bounds how long a read waits for the list writer to catch up.
const DrainTimeout = 250 * time.Millisecond

// Assembler builds the shopping-list response from the household data it is given.
type Assembler struct {
	Coalescer   *shopping.ListCoalescer
	Supply      *supply.Service
	SupplyRead  *supply.Service
	Shopping    *shopping.Store
	Pantry      PantryLister
	Ledger      *cart.Ledger
	Registry    *cart.Registry
	Adjustments interface {
		GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
	}
	Credentials *appcred.Vault
	DB          *sql.DB
	ReadDB      *sql.DB

	ConnectionDir *connection.Directory
	// StoreDisabled is the deploy-time switch that turns the Kroger store off.
	StoreDisabled bool
	// ViewerIsOwner says whether the caller owns the household; nil counts as an owner.
	ViewerIsOwner func(ctx context.Context, householdID string) (bool, error)
}

// Assembled is the shopping-list response before the handler wraps it.
type Assembled struct {
	Items           []api.ShoppingListEntryResponse
	StatusItems     []api.ShoppingListStatusEntryResponse
	OffList         []api.OffListRowResponse
	Stores          []api.ShoppingListStoreInfo
	AttentionGroups []api.AttentionGroupResponse
	StoreDisabled   *api.StoreDisabledResponse
	LastTripEndedAt *string
	LastTripEndedBy *string
	Cart            map[string]api.CartStateResponse
	Cursor          string
	ListStale       bool
}

// Assemble reads the household's list. providerQuery is the caller's explicit provider choice, if any.
func (a *Assembler) Assemble(ctx context.Context, scope tenant.Scope, providerQuery string, statusMode bool) (Assembled, error) {
	out := Assembled{}
	household := scope.HouseholdID()
	if a.Coalescer != nil {
		out.ListStale = !a.Coalescer.Drain(ctx, household, DrainTimeout)
	}
	readSvc := a.SupplyRead
	if readSvc == nil {
		readSvc = a.Supply
	}
	if readSvc == nil && a.ReadDB != nil {
		readSvc = supply.Open(a.ReadDB)
	}
	now := time.Now().UTC()
	provision, err := LoadSnapshot(ctx, scope, a.Pantry, a.Shopping)
	if err != nil {
		return out, err
	}
	if statusMode && a.Shopping != nil {
		purchased, err := a.Shopping.ListPurchasedAuto(ctx, scope)
		if err != nil {
			return out, httpx.Internal(err)
		}
		provision.Rows = append(provision.Rows, purchased...)
	}
	lineCtx, err := LoadLineStoreContext(ctx, a.reader(), scope)
	if err != nil {
		return out, err
	}
	providerID := TargetProviderID(ctx, scope, providerQuery, a.Registry, a.Credentials)
	ledger := map[string]cart.LedgerEntry{}
	if a.Ledger != nil && providerID != "" {
		ledger, err = a.Ledger.ListForProvider(ctx, scope, cart.ProviderID(providerID))
		if err != nil {
			return out, httpx.Internal(err)
		}
	}
	requested := map[string]int{}
	for itemID, row := range ledger {
		requested[itemID] = row.Requested
	}
	planViews := map[string]supply.LinePlanView{}
	if readSvc != nil {
		pv, perr := readSvc.PlanView(ctx, scope, now, requested)
		if fault := currentFault(&faultOnSupplyPlanViewSuccess); perr == nil && fault != nil {
			perr = fault()
		}
		if perr != nil {
			if statusMode {
				return out, httpx.Internal(perr)
			}
		} else {
			planViews = pv
		}
	}
	changes, err := a.Shopping.ListLineChanges(ctx, scope)
	if err != nil {
		return out, httpx.Internal(err)
	}
	touched, err := Touched(ctx, a.reader(), scope)
	if err != nil {
		return out, err
	}
	items, err := presentReplan(ctx, scope, providerID, provision, a.Ledger, a.Registry, a.Adjustments, lineCtx, a.Credentials, planViews, changes, touched, ledger, statusMode)
	if err != nil {
		return out, err
	}
	out.Items = items
	if statusMode {
		if err := a.assembleStatus(ctx, scope, &out, listLoad{
			provision: provision, lineCtx: lineCtx, providerID: providerID, ledger: ledger,
			planViews: planViews, changes: changes, readSvc: readSvc, now: now,
		}); err != nil {
			return out, err
		}
	}
	cur, err := ChangesCursor(ctx, a.reader(), household)
	if err != nil {
		return out, err
	}
	out.Cursor = cur
	return out, nil
}

// listLoad is what Assemble has read before the status-mode steps run.
type listLoad struct {
	provision  Provision
	lineCtx    *store.LineStoreContext
	providerID string
	ledger     map[string]cart.LedgerEntry
	planViews  map[string]supply.LinePlanView
	changes    map[string]shopping.LineChange
	readSvc    *supply.Service
	now        time.Time
}

// assembleStatus fills the status-only parts of the response: attention, off-list rows, stores and cart state.
func (a *Assembler) assembleStatus(ctx context.Context, scope tenant.Scope, out *Assembled, l listLoad) error {
	in, zftWork, err := a.loadAttentionInput(ctx, scope, out.Items, l)
	if err != nil {
		return err
	}
	switchOn := l.providerID == "kroger" && a.StoreDisabled
	if switchOn {
		out.StoreDisabled = &api.StoreDisabledResponse{ProviderID: l.providerID}
	}
	if err := a.applyConnectionGate(ctx, scope, &in, l, switchOn); err != nil {
		return err
	}
	perLine, groups := attention.Evaluate(in)
	productNames, err := OffListProductNames(ctx, a.reader(), scope, l.planViews)
	if err != nil {
		return httpx.Internal(err)
	}
	groupNames, err := OffListGroupNames(ctx, a.reader(), scope, l.planViews)
	if err != nil {
		return httpx.Internal(err)
	}
	off, wireGroups := BuildOffListAndGroups(l.planViews, l.changes, l.provision.Rows, perLine, groups, in.Skipped, in.Opening, l.lineCtx, l.ledger, l.providerID, productNames, groupNames)
	out.Items, off, err = ApplyZeroForTrip(ctx, a.reader(), out.Items, off, in.Skipped, l.planViews, productNames, groupNames, l.providerID, a.Adjustments, scope, &zftWork)
	if err != nil {
		return httpx.Internal(err)
	}
	out.OffList, out.AttentionGroups = off, wireGroups
	out.StatusItems = WireStatusItems(out.Items, perLine, l.planViews, productNames, groupNames)
	for i := range off {
		key := off[i].ID
		off[i].NeedsAttention = WireNeedsAttention(perLine[key])
	}
	out.Stores = StoreInfos(l.lineCtx)
	out.Cart = map[string]api.CartStateResponse{}
	if l.providerID != "" {
		cs, err := a.cartState(ctx, scope, l.providerID, l.ledger, l.now)
		if err != nil {
			return httpx.Internal(err)
		}
		out.Cart[l.providerID] = cs
	}
	return nil
}

// loadAttentionInput reads the household's marks, skips and send results the attention pass needs.
func (a *Assembler) loadAttentionInput(ctx context.Context, scope tenant.Scope, items []api.ShoppingListEntryResponse, l listLoad) (attention.EvaluateInput, ZeroForTripWork, error) {
	var in attention.EvaluateInput
	tripSeq, err := HouseholdTripSeq(ctx, a.reader(), scope)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	marks, err := attention.LoadMarks(ctx, a.reader(), scope)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	activeZero, err := attention.LoadActiveZero(ctx, a.reader(), scope)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	skips, err := ActiveSkips(ctx, a.reader(), scope)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	cutoff := attention.CutoffForSendRetention(l.now)
	sendRows, err := attention.LoadSendResults(ctx, a.reader(), scope, l.providerID, cutoff)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	stagedByItem, unpurchasedStaged := UnpurchasedStagedMaps(l.provision.Rows)
	itemGroups, err := attention.LoadItemProductGroups(ctx, a.reader(), scope, SendItemIDs(sendRows))
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	sendByLine := attention.MapSendResultsByLineKey(sendRows, stagedByItem, l.planViews, itemGroups)
	opening := false
	if l.readSvc != nil {
		settings, err := l.readSvc.Settings(ctx, scope)
		if fault := currentFault(&faultOnSupplySettingsSuccess); err == nil && fault != nil {
			err = fault()
		}
		if err != nil {
			return in, ZeroForTripWork{}, httpx.Internal(err)
		}
		opening = settings.Opening
	}
	zftWork, err := ClassifyActiveZeroForTrip(ctx, items, l.providerID, a.Adjustments, scope)
	if err != nil {
		return in, ZeroForTripWork{}, httpx.Internal(err)
	}
	if activeZero == nil {
		activeZero = map[string]struct{}{}
	}
	in = attention.EvaluateInput{
		TripSeq: tripSeq, Marks: marks, SendByLine: sendByLine,
		Skipped: skips, Opening: opening, ActiveZero: activeZero,
		PlanViews: l.planViews, UnpurchasedStaged: unpurchasedStaged, ProviderID: l.providerID,
		PlanViewEntryByKey: PlanViewEntryIDs(l.planViews, l.provision.Rows),
	}
	return in, zftWork, nil
}

// applyConnectionGate adds the provider connection block, the viewer's ownership and the sendable lines to in.
func (a *Assembler) applyConnectionGate(ctx context.Context, scope tenant.Scope, in *attention.EvaluateInput, l listLoad, switchOn bool) error {
	gate := ProviderGate(ctx, scope, a.Registry, a.Credentials)
	connBlock := ""
	var err error
	if l.providerID != "" && !switchOn && gate.Configured != nil && gate.Configured(l.providerID) {
		connBlock, err = a.connectionBlock(ctx, scope, l.providerID)
		if err != nil {
			return err
		}
	}
	in.ConnectionBlock = connBlock
	if connBlock == "" {
		return nil
	}
	in.ViewerIsOwner = true
	if a.ViewerIsOwner != nil {
		in.ViewerIsOwner, err = a.ViewerIsOwner(ctx, scope.HouseholdID())
	}
	if err != nil {
		return httpx.Internal(err)
	}
	in.Sendable = SendableLineKeys(l.lineCtx, l.provision.Items, l.provision.Rows, l.planViews, in.UnpurchasedStaged, l.providerID, gate)
	return nil
}

// connectionBlock reads the household's connection for providerID once and maps it
// with cart.ConnectionBlock; providers that are not registered never block.
func (a *Assembler) connectionBlock(ctx context.Context, scope tenant.Scope, providerID string) (string, error) {
	if a.Registry == nil || a.ConnectionDir == nil {
		return "", nil
	}
	provider, ok := a.Registry.Get(cart.ProviderID(providerID))
	if !ok {
		return "", nil
	}
	conn, err := a.ConnectionDir.Read(ctx, scope, providerID)
	if fault := currentFault(&faultAfterConnectionRead); err == nil && fault != nil {
		err = fault()
	}
	if err != nil {
		return "", httpx.Internal(err)
	}
	return cart.ConnectionBlock(provider.Capabilities().Auth, conn), nil
}

func (a *Assembler) reader() *sql.DB { return ReaderOr(a.ReadDB, a.DB) }

// ReaderOr picks the WAL read pool when one is configured.
func ReaderOr(read, write *sql.DB) *sql.DB {
	if read != nil {
		return read
	}
	return write
}

// cartState says whether the next send starts a new cart or adds to an open one.
func (a *Assembler) cartState(ctx context.Context, scope tenant.Scope, providerID string, ledger map[string]cart.LedgerEntry, now time.Time) (api.CartStateResponse, error) {
	state, err := cart.ReadCartState(ctx, a.reader(), scope, cart.ProviderID(providerID))
	if err != nil {
		return api.CartStateResponse{}, err
	}
	if state.Stale(now, CartRestartAfter) {
		return api.CartStateResponse{State: "new", RestartReason: cart.RestartStale}, nil
	}
	sent := cart.LedgerSentLines(ledger)
	if sent == 0 {
		return api.CartStateResponse{State: "new", RestartReason: state.RestartReason}, nil
	}
	resp := api.CartStateResponse{State: "open", SentLines: sent}
	if !state.OpenSince.IsZero() {
		resp.OpenSince = state.OpenSince.UTC().Format(time.RFC3339)
	}
	return resp, nil
}

func presentReplan(ctx context.Context, scope tenant.Scope, providerID string, provision Provision, ledgerStore *cart.Ledger, registry *cart.Registry, adjustments interface {
	GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
}, lineCtx *store.LineStoreContext, credentials *appcred.Vault, planViews map[string]supply.LinePlanView, changes map[string]shopping.LineChange, touched map[string]Edit, ledger map[string]cart.LedgerEntry, statusMode bool) ([]api.ShoppingListEntryResponse, error) {
	base, err := PresentList(ctx, scope, providerID, provision, ledgerStore, registry, adjustments, lineCtx, credentials)
	if err != nil {
		return nil, err
	}
	gate := ProviderGate(ctx, scope, registry, credentials)
	products := ProductIDByItemID(provision.Items)
	invByItem := map[string]inventory.Item{}
	for _, it := range provision.Items {
		invByItem[it.ID] = it
	}
	rowByItem := map[string]shopping.ShoppingListItem{}
	for _, row := range provision.Rows {
		rowByItem[row.ItemID] = row
	}
	for i := range base {
		row := rowByItem[base[i].ItemID]
		key := shopping.ItemLineKey(row.ItemID)
		if row.GroupID != "" {
			key = shopping.GroupLineKey(row.GroupID)
		}
		sent := 0
		if providerID != "" {
			sent = ledger[row.ItemID].Requested
		}
		base[i].Sent = sent
		base[i].StoreID = EffectiveStoreID(lineCtx, row, products[row.ItemID])
		base[i].StoreIDs = lineCtx.EffectiveStoreIDs(products[row.ItemID])
		base[i].CanSendToCart = LineCanSendToCart(lineCtx, row, products[row.ItemID], providerID, nil, gate)
		if edit, ok := touched[base[i].ID]; ok {
			base[i].Touched = true
			base[i].Edited = &api.ListEditResponse{ActorUserID: edit.Actor, ActorDisplayName: edit.Name, At: edit.At}
		}
		if pv, ok := planViews[key]; ok {
			base[i].PlanBasis = WirePlanBasis(pv)
			if base[i].Group != nil {
				base[i].Group.UsualItemID = pv.UsualItemID
			}
		}
		if ch, ok := changes[key]; ok {
			base[i].LastChange = WireLineChange(ch)
		}
		base[i].LineKey = key
		if statusMode {
			base[i].LineDisplayName = EntryLineDisplayName(base[i], invByItem[base[i].ItemID])
		}
	}
	return base, nil
}
