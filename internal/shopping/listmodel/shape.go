package listmodel

import (
	"log/slog"
	"sort"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/attention"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/supply"
)

// ProductIDByItemID maps inventory item ids to their product ids.
func ProductIDByItemID(items []inventory.Item) map[string]string {
	out := make(map[string]string, len(items))
	for _, item := range items {
		out[item.ID] = item.ProductID
	}
	return out
}

func EntryLineDisplayName(entry api.ShoppingListEntryResponse, inv inventory.Item) string {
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

func WirePlanBasis(pv supply.LinePlanView) *api.ShoppingListPlanBasis {
	return &api.ShoppingListPlanBasis{
		OnHand: pv.OnHand, OnHandAmount: pv.OnHandAmount, Unit: pv.Unit,
		Target: api.ShoppingPlanTarget{
			Kind: pv.Target.Kind, Value: pv.Target.Value, Par: pv.Target.Par,
			Goal: pv.Target.Goal, Unit: pv.Target.Unit, Units: pv.Target.Units,
		},
		RatePerMonth: pv.RatePerMonth, Replacing: pv.Replacing, Short: pv.Short,
	}
}

func WireLineChange(ch shopping.LineChange) *api.ListLineChangeResponse {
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

func WireNeedsAttention(na *attention.NeedsAttention) *api.NeedsAttentionResponse {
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

func EffectiveStoreID(lineCtx *store.LineStoreContext, row shopping.ShoppingListItem, productID string) *string {
	if lineCtx == nil {
		return nil
	}
	id := lineCtx.LineStore(row.RunStoreID, productID)
	if id == "" {
		return nil
	}
	return &id
}

func UnpurchasedStagedMaps(rows []shopping.ShoppingListItem) (map[string]attention.StagedRow, map[string]int) {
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

func SendItemIDs(rows []attention.SendResultRow) []string {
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

func PlanViewEntryIDs(planViews map[string]supply.LinePlanView, rows []shopping.ShoppingListItem) map[string]attention.PlanEntryIDs {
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

func WireStatusItems(items []api.ShoppingListEntryResponse, perLine map[string]*attention.NeedsAttention, planViews map[string]supply.LinePlanView, productNames, groupNames map[string]string) []api.ShoppingListStatusEntryResponse {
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
			NeedsAttention:            WireNeedsAttention(perLine[key]),
		}
	}
	return out
}

func BuildOffListAndGroups(planViews map[string]supply.LinePlanView, changes map[string]shopping.LineChange, rows []shopping.ShoppingListItem, perLine map[string]*attention.NeedsAttention, groups []attention.AttentionGroup, skipped map[string]struct{}, opening bool, lineCtx *store.LineStoreContext, ledger map[string]cart.LedgerEntry, providerID string, productNames, groupNames map[string]string) ([]api.OffListRowResponse, []api.AttentionGroupResponse) {
	staged := map[string]struct{}{}
	for _, row := range rows {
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

func CountShortNowStatus(items []api.ShoppingListStatusEntryResponse) int {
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

func CountNotOnList(off []api.OffListRowResponse) int {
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
		CanSendToCart: false, NeedsAttention: WireNeedsAttention(na),
		StoreID: EffectiveStoreID(lineCtx, shopping.ShoppingListItem{ItemID: pv.ItemID}, pv.ProductID),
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
	row.PlanBasis = WirePlanBasis(pv)
	if pv.GoalBlocked != "" {
		row.Blockers = pv.GoalBlockers
		row.Goal = pv.Goal
	}
	if ch.LineKey != "" {
		row.LastChange = WireLineChange(ch)
	}
	return row
}

func StoreInfos(lineCtx *store.LineStoreContext) []api.ShoppingListStoreInfo {
	if lineCtx == nil || !lineCtx.HasStores() {
		return []api.ShoppingListStoreInfo{}
	}
	return []api.ShoppingListStoreInfo{}
}

// SendableLineKeys returns the line keys whose line may be sent to providerID's
// cart, resolved from the unpurchased staged row when there is one and from the
// plan view's product otherwise.
func SendableLineKeys(lineCtx *store.LineStoreContext, items []inventory.Item, rows []shopping.ShoppingListItem, planViews map[string]supply.LinePlanView, unpurchasedStaged map[string]int, providerID string, gate store.ProviderGate) map[string]struct{} {
	products := ProductIDByItemID(items)
	stagedByKey := map[string]shopping.ShoppingListItem{}
	for _, row := range rows {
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
