package server

import (
	"strings"

	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
)

func exportScopeFromItemIDs(itemIDs []string) map[string]struct{} {
	if len(itemIDs) == 0 {
		return nil
	}
	out := make(map[string]struct{}, len(itemIDs))
	for _, itemID := range itemIDs {
		itemID = strings.TrimSpace(itemID)
		if itemID == "" {
			continue
		}
		out[itemID] = struct{}{}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func validateExportItemIDs(provision shoppingProvision, scope map[string]struct{}) error {
	if scope == nil {
		return nil
	}
	known := make(map[string]struct{}, len(provision.Rows))
	for _, row := range provision.Rows {
		known[row.ItemID] = struct{}{}
	}
	for itemID := range scope {
		if _, ok := known[itemID]; !ok {
			return &HTTPError{Code: 422, Message: "That item isn't on your shopping list."}
		}
	}
	return nil
}

func validateUseItemIDsSwap(provision shoppingProvision, useItemIDs map[string]string) error {
	if len(useItemIDs) == 0 {
		return nil
	}
	for _, entry := range provision.Rows {
		if useID := useItemIDs[entry.ItemID]; useID != "" && useID != entry.ItemID {
			return &HTTPError{Code: 422, Message: "Choose a product on this line."}
		}
	}
	return nil
}

func validateScopedExportCart(provision shoppingProvision, lineCtx *store.LineStoreContext, providerID string, scope map[string]struct{}, products map[string]string, gate store.ProviderGate) error {
	if scope == nil {
		return nil
	}
	rowsByItem := map[string]shopping.ShoppingListItem{}
	for _, row := range provision.Rows {
		rowsByItem[row.ItemID] = row
	}
	for itemID := range scope {
		row := rowsByItem[itemID]
		storeID := ""
		if lineCtx != nil {
			storeID = lineCtx.LineStore(row.RunStoreID, products[itemID])
		}
		if !store.CanSendToCart(lineCtx, storeID, providerID, gate) {
			return &HTTPError{Code: 422, Message: "This line is not for your online cart."}
		}
	}
	return nil
}
