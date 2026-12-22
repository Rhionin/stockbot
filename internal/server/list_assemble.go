package server

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/attention"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

const listDrainTimeout = 250 * time.Millisecond

type listAssembler struct {
	Coalescer   *shopping.ListCoalescer
	Supply      *supply.Service
	SupplyRead  *supply.Service
	Shopping    *shopping.Store
	Pantry      pantryLister
	Ledger      *cart.Ledger
	Registry    *cart.Registry
	Adjustments interface {
		GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
	}
	Credentials *appcred.Vault
	DB          *sql.DB
	ReadDB      *sql.DB

	ConnectionDir *connection.Directory
	ProviderEnv   ProviderEnv
	Auth          *auth.Service
}

type assembledList struct {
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

func (a *listAssembler) assembleShoppingListReplan(req Request[struct{}, struct{}], scope tenant.Scope, statusMode bool) (assembledList, error) {
	out := assembledList{}
	household := scope.HouseholdID()
	if a.Coalescer != nil {
		out.ListStale = !a.Coalescer.Drain(req.Context, household, listDrainTimeout)
	}
	readSvc := a.SupplyRead
	if readSvc == nil {
		readSvc = a.Supply
	}
	if readSvc == nil && a.ReadDB != nil {
		readSvc = supply.Open(a.ReadDB)
	}
	now := time.Now().UTC()
	provision, err := loadShoppingSnapshot(req.Context, scope, a.Pantry, a.Shopping)
	if err != nil {
		return out, err
	}
	if statusMode && a.Shopping != nil {
		purchased, err := a.Shopping.ListPurchasedAuto(req.Context, scope)
		if err != nil {
			return out, InternalError(err)
		}
		provision.Rows = append(provision.Rows, purchased...)
	}
	lineCtx, err := loadLineStoreContext(req.Context, a.reader(), scope)
	if err != nil {
		return out, err
	}
	providerID := targetProviderID(req, scope, a.Registry, a.Credentials)
	ledger := map[string]cart.LedgerEntry{}
	if a.Ledger != nil && providerID != "" {
		ledger, err = a.Ledger.ListForProvider(req.Context, scope, cart.ProviderID(providerID))
		if err != nil {
			return out, InternalError(err)
		}
	}
	requested := map[string]int{}
	for itemID, row := range ledger {
		requested[itemID] = row.Requested
	}
	planViews := map[string]supply.LinePlanView{}
	if readSvc != nil {
		pv, perr := readSvc.PlanView(req.Context, scope, now, requested)
		if perr == nil && faultOnSupplyPlanViewSuccess != nil {
			perr = faultOnSupplyPlanViewSuccess()
		}
		if perr != nil {
			if statusMode {
				return out, InternalError(perr)
			}
		} else {
			planViews = pv
		}
	}
	changes, err := a.Shopping.ListLineChanges(req.Context, scope)
	if err != nil {
		return out, InternalError(err)
	}
	touched, err := listmodel.Touched(req.Context, a.reader(), scope)
	if err != nil {
		return out, err
	}
	items, err := presentShoppingListReplan(req, scope, provision, a.Ledger, a.Registry, a.Adjustments, lineCtx, a.Credentials, planViews, changes, touched, ledger, statusMode)
	if err != nil {
		return out, err
	}
	out.Items = items
	if statusMode {
		tripSeq, err := listmodel.HouseholdTripSeq(req.Context, a.reader(), scope)
		if err != nil {
			return out, InternalError(err)
		}
		marks, err := attention.LoadMarks(req.Context, a.reader(), scope)
		if err != nil {
			return out, InternalError(err)
		}
		activeZero, err := attention.LoadActiveZero(req.Context, a.reader(), scope)
		if err != nil {
			return out, InternalError(err)
		}
		skips, err := listmodel.ActiveSkips(req.Context, a.reader(), scope)
		if err != nil {
			return out, InternalError(err)
		}
		cutoff := attention.CutoffForSendRetention(now)
		sendRows, err := attention.LoadSendResults(req.Context, a.reader(), scope, providerID, cutoff)
		if err != nil {
			return out, InternalError(err)
		}
		stagedByItem, unpurchasedStaged := listmodel.UnpurchasedStagedMaps(provision.Rows)
		itemIDs := listmodel.SendItemIDs(sendRows)
		itemGroups, err := attention.LoadItemProductGroups(req.Context, a.reader(), scope, itemIDs)
		if err != nil {
			return out, InternalError(err)
		}
		sendByLine := attention.MapSendResultsByLineKey(sendRows, stagedByItem, planViews, itemGroups)
		opening := false
		if readSvc != nil {
			settings, err := readSvc.Settings(req.Context, scope)
			if err == nil && faultOnSupplySettingsSuccess != nil {
				err = faultOnSupplySettingsSuccess()
			}
			if err != nil {
				return out, InternalError(err)
			}
			opening = settings.Opening
		}
		zftWork, err := listmodel.ClassifyActiveZeroForTrip(req.Context, out.Items, providerID, a.Adjustments, scope)
		if err != nil {
			return out, InternalError(err)
		}
		if activeZero == nil {
			activeZero = map[string]struct{}{}
		}
		entryByKey := listmodel.PlanViewEntryIDs(planViews, provision.Rows)
		switchOn := providerID == "kroger" && a.ProviderEnv.Disabled
		if switchOn {
			out.StoreDisabled = &api.StoreDisabledResponse{ProviderID: providerID}
		}
		gate := providerGate(req.Context, scope, a.Registry, a.Credentials)
		connBlock := ""
		if providerID != "" && !switchOn && gate.Configured != nil && gate.Configured(providerID) {
			connBlock, err = a.connectionBlock(req.Context, scope, providerID)
			if err != nil {
				return out, err
			}
		}
		viewerIsOwner := false
		var sendable map[string]struct{}
		if connBlock != "" {
			viewerIsOwner, err = viewerIsHouseholdOwner(req.Context, a.Auth, household)
			if err != nil {
				return out, InternalError(err)
			}
			sendable = listmodel.SendableLineKeys(lineCtx, provision.Items, provision.Rows, planViews, unpurchasedStaged, providerID, gate)
		}
		perLine, groups := attention.Evaluate(attention.EvaluateInput{
			TripSeq: tripSeq, Marks: marks, SendByLine: sendByLine,
			Skipped: skips, Opening: opening, ActiveZero: activeZero,
			PlanViews: planViews, UnpurchasedStaged: unpurchasedStaged, ProviderID: providerID,
			PlanViewEntryByKey: entryByKey,
			ConnectionBlock:    connBlock, Sendable: sendable, ViewerIsOwner: viewerIsOwner,
		})
		productNames, err := listmodel.OffListProductNames(req.Context, a.reader(), scope, planViews)
		if err != nil {
			return out, InternalError(err)
		}
		groupNames, err := listmodel.OffListGroupNames(req.Context, a.reader(), scope, planViews)
		if err != nil {
			return out, InternalError(err)
		}
		off, wireGroups := listmodel.BuildOffListAndGroups(planViews, changes, provision.Rows, perLine, groups, skips, opening, lineCtx, ledger, providerID, productNames, groupNames)
		out.Items, off, err = listmodel.ApplyZeroForTrip(req.Context, a.reader(), out.Items, off, skips, planViews, productNames, groupNames, providerID, a.Adjustments, scope, &zftWork)
		if err != nil {
			return out, InternalError(err)
		}
		out.OffList, out.AttentionGroups = off, wireGroups
		out.StatusItems = listmodel.WireStatusItems(out.Items, perLine, planViews, productNames, groupNames)
		for i := range off {
			key := off[i].ID
			off[i].NeedsAttention = listmodel.WireNeedsAttention(perLine[key])
		}
		out.Stores = listmodel.StoreInfos(lineCtx)
		out.Cart = map[string]api.CartStateResponse{}
		if providerID != "" {
			cs, err := a.cartState(req.Context, scope, providerID, ledger, now)
			if err != nil {
				return out, InternalError(err)
			}
			out.Cart[providerID] = cs
		}
	}
	cur, err := listmodel.ChangesCursor(req.Context, a.reader(), household)
	if err != nil {
		return out, err
	}
	out.Cursor = cur
	return out, nil
}

func presentShoppingListReplan(req Request[struct{}, struct{}], scope tenant.Scope, provision shoppingProvision, ledgerStore *cart.Ledger, registry *cart.Registry, adjustments interface {
	GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
}, lineCtx *store.LineStoreContext, credentials *appcred.Vault, planViews map[string]supply.LinePlanView, changes map[string]shopping.LineChange, touched map[string]listmodel.Edit, ledger map[string]cart.LedgerEntry, statusMode bool) ([]api.ShoppingListEntryResponse, error) {
	base, err := presentShoppingList(req, scope, provision, ledgerStore, registry, adjustments, lineCtx, credentials)
	if err != nil {
		return nil, err
	}
	providerID := targetProviderID(req, scope, registry, credentials)
	gate := providerGate(req.Context, scope, registry, credentials)
	products := listmodel.ProductIDByItemID(provision.Items)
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
		base[i].StoreID = listmodel.EffectiveStoreID(lineCtx, row, products[row.ItemID])
		base[i].CanSendToCart = lineCanSendToCart(lineCtx, row, products[row.ItemID], providerID, nil, gate)
		if edit, ok := touched[base[i].ID]; ok {
			base[i].Touched = true
			base[i].Edited = &api.ListEditResponse{ActorUserID: edit.Actor, ActorDisplayName: edit.Name, At: edit.At}
		}
		if pv, ok := planViews[key]; ok {
			base[i].PlanBasis = listmodel.WirePlanBasis(pv)
			if base[i].Group != nil {
				base[i].Group.UsualItemID = pv.UsualItemID
			}
		}
		if ch, ok := changes[key]; ok {
			base[i].LastChange = listmodel.WireLineChange(ch)
		}
		base[i].LineKey = key
		if statusMode {
			base[i].LineDisplayName = listmodel.EntryLineDisplayName(base[i], invByItem[base[i].ItemID])
		}
	}
	return base, nil
}

// connectionBlock reads the household's connection for providerID once and maps it
// with cart.ConnectionBlock; providers that are not registered never block.
func (a *listAssembler) connectionBlock(ctx context.Context, scope tenant.Scope, providerID string) (string, error) {
	if a.Registry == nil || a.ConnectionDir == nil {
		return "", nil
	}
	provider, ok := a.Registry.Get(cart.ProviderID(providerID))
	if !ok {
		return "", nil
	}
	conn, err := a.ConnectionDir.Read(ctx, scope, providerID)
	if err == nil && faultAfterConnectionRead != nil {
		err = faultAfterConnectionRead()
	}
	if err != nil {
		return "", InternalError(err)
	}
	return cart.ConnectionBlock(provider.Capabilities().Auth, conn), nil
}

func (a *listAssembler) reader() *sql.DB { return readerOr(a.ReadDB, a.DB) }

// readerOr picks the WAL read pool when one is configured.
func readerOr(read, write *sql.DB) *sql.DB {
	if read != nil {
		return read
	}
	return write
}

// cartState says whether the next send starts a new cart or adds to an open one.
func (a *listAssembler) cartState(ctx context.Context, scope tenant.Scope, providerID string, ledger map[string]cart.LedgerEntry, now time.Time) (api.CartStateResponse, error) {
	state, err := cart.ReadCartState(ctx, a.reader(), scope, cart.ProviderID(providerID))
	if err != nil {
		return api.CartStateResponse{}, err
	}
	if state.Stale(now, cartRestartAfter) {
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
