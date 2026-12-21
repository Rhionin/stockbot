package server

import (
	"context"
	"database/sql"
	"log/slog"
	"sort"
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
		stagedByItem, unpurchasedStaged := unpurchasedStagedMaps(provision.Rows)
		itemIDs := sendItemIDs(sendRows)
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
		zftWork, err := classifyActiveZeroForTrip(req.Context, out.Items, providerID, a.Adjustments, scope)
		if err != nil {
			return out, InternalError(err)
		}
		if activeZero == nil {
			activeZero = map[string]struct{}{}
		}
		entryByKey := planViewEntryIDs(planViews, provision.Rows)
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
			sendable = sendableLineKeys(lineCtx, provision, planViews, unpurchasedStaged, providerID, gate)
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
		off, wireGroups := buildOffListAndGroups(planViews, changes, provision, perLine, groups, skips, opening, lineCtx, ledger, providerID, productNames, groupNames)
		out.Items, off, err = applyZeroForTrip(req.Context, a.reader(), out.Items, off, skips, planViews, productNames, groupNames, providerID, a.Adjustments, scope, &zftWork)
		if err != nil {
			return out, InternalError(err)
		}
		out.OffList, out.AttentionGroups = off, wireGroups
		out.StatusItems = wireStatusItems(out.Items, perLine, planViews, productNames, groupNames)
		for i := range off {
			key := off[i].ID
			off[i].NeedsAttention = wireNeedsAttention(perLine[key])
		}
		out.Stores = listStoreInfos(lineCtx)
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
	products := productIDByItemID(provision.Items)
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
		base[i].StoreID = effectiveStoreID(lineCtx, row, products[row.ItemID])
		base[i].CanSendToCart = lineCanSendToCart(lineCtx, row, products[row.ItemID], providerID, nil, gate)
		if edit, ok := touched[base[i].ID]; ok {
			base[i].Touched = true
			base[i].Edited = &api.ListEditResponse{ActorUserID: edit.Actor, ActorDisplayName: edit.Name, At: edit.At}
		}
		if pv, ok := planViews[key]; ok {
			base[i].PlanBasis = wirePlanBasis(pv)
			if base[i].Group != nil {
				base[i].Group.UsualItemID = pv.UsualItemID
			}
		}
		if ch, ok := changes[key]; ok {
			base[i].LastChange = wireLineChange(ch)
		}
		base[i].LineKey = key
		if statusMode {
			base[i].LineDisplayName = listEntryLineDisplayName(base[i], invByItem[base[i].ItemID])
		}
	}
	return base, nil
}

func listEntryLineDisplayName(entry api.ShoppingListEntryResponse, inv inventory.Item) string {
	if entry.Group != nil && entry.Group.Name != "" {
		return entry.Group.Name
	}
	if inv.Product != nil && inv.Product.Name != "" {
		return inv.Product.Name
	}
	if entry.Group != nil {
		for _, m := range entry.Group.Members {
			if m.ItemID == entry.ItemID && m.Name != "" {
				return m.Name
			}
		}
	}
	return ""
}

func wirePlanBasis(pv supply.LinePlanView) *api.ShoppingListPlanBasis {
	return &api.ShoppingListPlanBasis{
		OnHand: pv.OnHand, OnHandAmount: pv.OnHandAmount, Unit: pv.Unit,
		Target: api.ShoppingPlanTarget{
			Kind: pv.Target.Kind, Value: pv.Target.Value, Par: pv.Target.Par,
			Goal: pv.Target.Goal, Unit: pv.Target.Unit,
		},
		RatePerMonth: pv.RatePerMonth, Replacing: pv.Replacing, Short: pv.Short,
	}
}

func wireLineChange(ch shopping.LineChange) *api.ListLineChangeResponse {
	resp := &api.ListLineChangeResponse{
		Effect: ch.Effect, Cause: ch.Cause,
		FromQty: ch.FromQty, ToQty: ch.ToQty, N: ch.N,
		ActorUserID: ch.ActorUserID, ActorDisplayName: ch.ActorDisplayName,
		At: ch.At.UTC().Format(time.RFC3339Nano), TripSeq: ch.TripSeq,
	}
	if ch.Reason != "" {
		resp.Reason = string(ch.Reason)
	}
	return resp
}

func wireNeedsAttention(na *attention.NeedsAttention) *api.NeedsAttentionResponse {
	if na == nil {
		return nil
	}
	others := attention.FormatReasons(na.Others)
	fix := api.NeedsAttentionFixResponse{
		Code: na.Fix.Code, Allowed: na.Fix.Allowed, Who: nil,
		Target: api.NeedsAttentionFixTarget{
			EntryID: na.Fix.Target.EntryID, ItemID: na.Fix.Target.ItemID,
			GroupID: na.Fix.Target.GroupID, ProductID: na.Fix.Target.ProductID,
			ProviderID: na.Fix.Target.ProviderID,
		},
	}
	if na.Fix.Who != nil {
		fix.Who = &api.NeedsAttentionWho{Role: na.Fix.Who.Role}
	}
	return &api.NeedsAttentionResponse{
		Reason: string(na.Reason), Detail: na.Detail, Others: others, Stuck: na.Stuck, Fix: fix,
	}
}

func effectiveStoreID(lineCtx *store.LineStoreContext, row shopping.ShoppingListItem, productID string) *string {
	if lineCtx == nil {
		return nil
	}
	id := lineCtx.LineStore(row.RunStoreID, productID)
	if id == "" {
		return nil
	}
	return &id
}

func unpurchasedStagedMaps(rows []shopping.ShoppingListItem) (map[string]attention.StagedRow, map[string]int) {
	byItem := map[string]attention.StagedRow{}
	byKey := map[string]int{}
	for _, row := range rows {
		if row.PurchasedAt != nil {
			continue
		}
		key := shopping.ItemLineKey(row.ItemID)
		if row.GroupID != "" {
			key = shopping.GroupLineKey(row.GroupID)
		}
		if row.Quantity >= 1 {
			if cur, ok := byKey[key]; !ok || row.Quantity > cur {
				byKey[key] = row.Quantity
			}
		}
		if row.Quantity >= 1 {
			byItem[row.ItemID] = attention.StagedRow{ItemID: row.ItemID, GroupID: row.GroupID, Qty: row.Quantity}
		}
	}
	return byItem, byKey
}

func sendItemIDs(rows []attention.SendResultRow) []string {
	seen := map[string]struct{}{}
	var ids []string
	for _, row := range rows {
		if _, ok := seen[row.ItemID]; ok {
			continue
		}
		seen[row.ItemID] = struct{}{}
		ids = append(ids, row.ItemID)
	}
	return ids
}

func planViewEntryIDs(planViews map[string]supply.LinePlanView, rows []shopping.ShoppingListItem) map[string]attention.PlanEntryIDs {
	out := map[string]attention.PlanEntryIDs{}
	for key, pv := range planViews {
		out[key] = attention.PlanEntryIDs{ItemID: pv.ItemID, GroupID: pv.GroupID}
	}
	for _, row := range rows {
		if row.PurchasedAt != nil || row.ID == "" {
			continue
		}
		key := shopping.ItemLineKey(row.ItemID)
		if row.GroupID != "" {
			key = shopping.GroupLineKey(row.GroupID)
		}
		ids := out[key]
		ids.ItemID = row.ItemID
		if row.GroupID != "" {
			ids.GroupID = row.GroupID
		}
		ids.EntryID = row.ID
		out[key] = ids
	}
	return out
}

func wireStatusItems(items []api.ShoppingListEntryResponse, perLine map[string]*attention.NeedsAttention, planViews map[string]supply.LinePlanView, productNames, groupNames map[string]string) []api.ShoppingListStatusEntryResponse {
	out := make([]api.ShoppingListStatusEntryResponse, len(items))
	for i, item := range items {
		key := item.LineKey
		if key == "" {
			key = shopping.ItemLineKey(item.ItemID)
		}
		pv := planViews[key]
		if pv.ItemID == "" {
			pv.ItemID = item.ItemID
		}
		if item.Group != nil && pv.GroupID == "" {
			pv.GroupID = item.Group.ID
		}
		name := offListDisplayName(pv, productNames, groupNames)
		if name == "" {
			name = shoppingListEntryLineName(item)
		}
		out[i] = api.ShoppingListStatusEntryResponse{
			ShoppingListEntryResponse: item,
			Name:                      name,
			NeedsAttention:            wireNeedsAttention(perLine[key]),
		}
	}
	return out
}

func buildOffListAndGroups(planViews map[string]supply.LinePlanView, changes map[string]shopping.LineChange, provision shoppingProvision, perLine map[string]*attention.NeedsAttention, groups []attention.AttentionGroup, skipped map[string]struct{}, opening bool, lineCtx *store.LineStoreContext, ledger map[string]cart.LedgerEntry, providerID string, productNames, groupNames map[string]string) ([]api.OffListRowResponse, []api.AttentionGroupResponse) {
	staged := map[string]struct{}{}
	for _, row := range provision.Rows {
		key := shopping.ItemLineKey(row.ItemID)
		if row.GroupID != "" {
			key = shopping.GroupLineKey(row.GroupID)
		}
		staged[key] = struct{}{}
	}
	var off []api.OffListRowResponse
	addOff := func(key string) {
		if _, on := staged[key]; on {
			return
		}
		pv := planViews[key]
		ch := changes[key]
		na := perLine[key]
		reason := offListReason(key, pv, ch, na, skipped, opening, nil)
		if reason == "" {
			return
		}
		if _, already := findOffList(off, key); already {
			return
		}
		name := offListDisplayName(pv, productNames, groupNames)
		if name == key {
			name = ""
		}
		if name == "" {
			slog.Warn("off_list_row_unnamed", "line_key", key)
		}
		off = append(off, offListRow(key, name, pv, ch, na, reason, lineCtx, ledger, providerID))
	}
	for key := range skipped {
		addOff(key)
	}
	if opening {
		for key, pv := range planViews {
			if pv.Buy <= 0 {
				continue
			}
			addOff(key)
		}
	}
	for key, ch := range changes {
		if ch.Effect != shopping.EffectTakenOff {
			continue
		}
		addOff(key)
	}
	for key, na := range perLine {
		if na == nil {
			continue
		}
		addOff(key)
	}
	for key, pv := range planViews {
		if pv.GoalBlocked != "" {
			addOff(key)
		}
	}
	sort.Slice(off, func(i, j int) bool { return off[i].ID < off[j].ID })
	wireGroups := make([]api.AttentionGroupResponse, len(groups))
	for i, g := range groups {
		wireGroups[i] = api.AttentionGroupResponse{
			Reason: string(g.Reason), Detail: g.Detail, Count: g.Count, Stuck: g.Stuck, RowKeys: g.RowKeys,
		}
	}
	return off, wireGroups
}

func offListReason(key string, pv supply.LinePlanView, ch shopping.LineChange, na *attention.NeedsAttention, skipped map[string]struct{}, opening bool, zeroForTrip map[string]struct{}) string {
	if _, ok := skipped[key]; ok {
		return "removed"
	}
	if _, ok := zeroForTrip[key]; ok {
		return "zero_for_trip"
	}
	if ch.Effect == shopping.EffectTakenOff {
		return "taken_off"
	}
	if opening && pv.Buy > 0 {
		return "opening"
	}
	if pv.GoalBlocked != "" {
		return pv.GoalBlocked
	}
	if na != nil {
		return "not_on_list"
	}
	return ""
}

func countReplanShortNowStatus(items []api.ShoppingListStatusEntryResponse) int {
	seen := map[string]struct{}{}
	n := 0
	for _, item := range items {
		if item.Quantity <= 0 || item.NeedsAttention != nil {
			continue
		}
		key := item.LineKey
		if key == "" {
			key = shopping.ItemLineKey(item.ItemID)
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		n++
	}
	return n
}

func countReplanNotOnList(off []api.OffListRowResponse) int {
	n := 0
	for _, row := range off {
		if row.NeedsAttention != nil {
			continue
		}
		switch row.OffListReason {
		case "removed", "opening", "taken_off", "zero_for_trip", supply.GoalBlockedSizeMissing, supply.GoalBlockedUnitsMismatch:
			n++
		}
	}
	return n
}

func offListDisplayName(pv supply.LinePlanView, productNames, groupNames map[string]string) string {
	if pv.GroupID != "" {
		if name := groupNames[pv.GroupID]; name != "" {
			return name
		}
	}
	if pv.ProductID != "" {
		if name := productNames[pv.ProductID]; name != "" {
			return name
		}
	}
	return ""
}

func findOffList(rows []api.OffListRowResponse, id string) (api.OffListRowResponse, bool) {
	for _, r := range rows {
		if r.ID == id {
			return r, true
		}
	}
	return api.OffListRowResponse{}, false
}

func offListRow(key, name string, pv supply.LinePlanView, ch shopping.LineChange, na *attention.NeedsAttention, offListReason string, lineCtx *store.LineStoreContext, ledger map[string]cart.LedgerEntry, providerID string) api.OffListRowResponse {
	sent := 0
	if pv.ItemID != "" && providerID != "" {
		sent = ledger[pv.ItemID].Requested
	}
	row := api.OffListRowResponse{
		ID: key, Name: name, OffListReason: offListReason, Sent: sent,
		CanSendToCart: false, NeedsAttention: wireNeedsAttention(na),
		StoreID: effectiveStoreID(lineCtx, shopping.ShoppingListItem{ItemID: pv.ItemID}, pv.ProductID),
	}
	if pv.ItemID != "" {
		row.ItemID = pv.ItemID
	}
	if pv.GroupID != "" {
		row.GroupID = pv.GroupID
	}
	if pv.ProductID != "" {
		row.ProductID = pv.ProductID
	}
	if pv.Buy > 0 {
		row.Quantity = pv.Buy
	}
	row.PlanBasis = wirePlanBasis(pv)
	if pv.GoalBlocked != "" {
		row.Blockers = pv.GoalBlockers
		row.Goal = pv.Goal
	}
	if ch.LineKey != "" {
		row.LastChange = wireLineChange(ch)
	}
	return row
}

func listStoreInfos(lineCtx *store.LineStoreContext) []api.ShoppingListStoreInfo {
	if lineCtx == nil || !lineCtx.HasStores() {
		return []api.ShoppingListStoreInfo{}
	}
	return []api.ShoppingListStoreInfo{}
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

// sendableLineKeys returns the line keys whose line may be sent to providerID's
// cart, resolved from the unpurchased staged row when there is one and from the
// plan view's product otherwise.
func sendableLineKeys(lineCtx *store.LineStoreContext, provision shoppingProvision, planViews map[string]supply.LinePlanView, unpurchasedStaged map[string]int, providerID string, gate store.ProviderGate) map[string]struct{} {
	products := productIDByItemID(provision.Items)
	stagedByKey := map[string]shopping.ShoppingListItem{}
	for _, row := range provision.Rows {
		if row.PurchasedAt != nil || row.Quantity < 1 {
			continue
		}
		key := shopping.ItemLineKey(row.ItemID)
		if row.GroupID != "" {
			key = shopping.GroupLineKey(row.GroupID)
		}
		if _, ok := stagedByKey[key]; !ok {
			stagedByKey[key] = row
		}
	}
	keys := map[string]struct{}{}
	for key := range planViews {
		keys[key] = struct{}{}
	}
	for key := range unpurchasedStaged {
		keys[key] = struct{}{}
	}
	out := map[string]struct{}{}
	for key := range keys {
		var runStoreID *string
		productID := planViews[key].ProductID
		if row, ok := stagedByKey[key]; ok {
			runStoreID = row.RunStoreID
			productID = products[row.ItemID]
		}
		storeID := lineCtx.LineStore(runStoreID, productID)
		if store.CanSendToCart(lineCtx, storeID, providerID, gate) {
			out[key] = struct{}{}
		}
	}
	return out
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
