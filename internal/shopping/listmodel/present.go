package listmodel

import (
	"context"
	"sort"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/httpx"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// GroupResponse is the wire shape of the group a list line stands for.
func GroupResponse(item *shopping.ShoppingListItem) *api.ShoppingListGroupResponse {
	if item == nil || item.GroupID == "" {
		return nil
	}
	members := make([]api.ShoppingListGroupMemberResponse, len(item.GroupMembers))
	for i, member := range item.GroupMembers {
		resp := api.ShoppingListGroupMemberResponse{
			ItemID:    member.ItemID,
			ProductID: member.ProductID,
			Name:      member.Name,
			ImageURL:  member.ImageURL,
			Brand:     member.Brand,
			NetAmount: member.NetAmount,
			NetUnit:   member.NetUnit,
			PackCount: member.PackCount,
			OnHand:    member.OnHand,
			Barcodes:  member.Barcodes,
		}
		if member.LastStockedAt != nil {
			ts := member.LastStockedAt.Format(time.RFC3339)
			resp.LastStockedAt = &ts
		}
		members[i] = resp
	}
	return &api.ShoppingListGroupResponse{
		ID:            item.GroupID,
		Name:          item.GroupName,
		Rule:          item.GroupRule,
		RuleConfirmed: item.RuleConfirmed,
		Members:       members,
	}
}

// PresentList shapes the staged rows into list entries, netting out what was already sent to the cart.
func PresentList(ctx context.Context, scope tenant.Scope, providerID string, provision Provision, ledgerStore *cart.Ledger, registry *cart.Registry, adjustments interface {
	GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
}, lineCtx *store.LineStoreContext, credentials *appcred.Vault) ([]api.ShoppingListEntryResponse, error) {
	itemByID := make(map[string]inventory.Item, len(provision.Items))
	products := ProductIDByItemID(provision.Items)
	for _, item := range provision.Items {
		itemByID[item.ID] = item
	}

	rows := append([]shopping.ShoppingListItem(nil), provision.Rows...)
	sort.Slice(rows, func(i, j int) bool {
		left := itemByID[rows[i].ItemID].ProductID
		right := itemByID[rows[j].ItemID].ProductID
		if left != right {
			return left < right
		}
		return rows[i].ItemID < rows[j].ItemID
	})

	var err error
	ledger := map[string]cart.LedgerEntry{}
	if ledgerStore != nil && providerID != "" {
		ledger, err = ledgerStore.ListForProvider(ctx, scope, cart.ProviderID(providerID))
		if err != nil {
			return nil, httpx.Internal(err)
		}
	}

	gate := ProviderGate(ctx, scope, registry, credentials)
	resp := make([]api.ShoppingListEntryResponse, 0, len(rows))
	for _, row := range rows {
		cartLine := LineCanSendToCart(lineCtx, row, products[row.ItemID], providerID, nil, gate)
		computed := row.Quantity
		lineProvider := ""
		if cartLine && providerID != "" {
			lineProvider = providerID
			if requested := ledger[row.ItemID].Requested; requested > 0 {
				computed -= requested
				if computed < 0 {
					computed = 0
				}
			}
		}
		provisionQty := computed
		var adjustment *int
		if cartLine && providerID != "" && row.ID != "" && adjustments != nil {
			adj, adjErr := adjustments.GetAdjustment(ctx, scope, row.ID, providerID)
			if adjErr != nil {
				return nil, httpx.Internal(adjErr)
			}
			if adj != nil {
				adjustment = &adj.Quantity
				provisionQty = adj.Quantity
			}
		}
		entry := api.ShoppingListEntryResponse{
			ID: row.ID, ItemID: row.ItemID, Quantity: provisionQty, Source: row.Source, Note: row.Note,
			Provider: lineProvider, ComputedQuantity: computed, Adjustment: adjustment,
			Group: GroupResponse(&row),
		}
		if row.PurchasedAt != nil {
			ts := row.PurchasedAt.Format(time.RFC3339)
			entry.PurchasedAt = &ts
		}
		if !cartLine {
			entry.ComputedQuantity = row.Quantity
			entry.Quantity = row.Quantity
		}
		resp = append(resp, entry)
	}
	return resp, nil
}

// TargetProviderID is the provider named by the request's provider query, else the
// household's only configured provider, else "".
func TargetProviderID(ctx context.Context, scope tenant.Scope, query string, registry *cart.Registry, credentials *appcred.Vault) string {
	if query != "" {
		return query
	}
	if id, ok := SoleConfiguredProvider(ctx, scope, registry, credentials); ok {
		return id
	}
	return ""
}
