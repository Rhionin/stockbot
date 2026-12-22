package server

import (
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
)

// ShoppingListSummaryResponse is GET /api/shopping-list/summary.
type ShoppingListSummaryResponse struct {
	ShortNow        int                          `json:"shortNow"`
	NeedsAttention  int                          `json:"needsAttention"`
	NotOnList       int                          `json:"notOnList"`
	Cursor          string                       `json:"cursor"`
	ListStale       bool                         `json:"listStale"`
	AttentionGroups []api.AttentionGroupResponse `json:"attentionGroups,omitempty"`
	LastTripEndedAt *string                      `json:"lastTripEndedAt,omitempty"`
	LastTripEndedBy *string                      `json:"lastTripEndedBy,omitempty"`
	StoreDisabled   *api.StoreDisabledResponse   `json:"storeDisabled,omitempty"`
}

// shoppingListItemPathParams holds path parameters for item-specific endpoints.
type shoppingListItemPathParams struct {
	ID string `json:"id"`
}

// shoppingListItemToResponse converts a ShoppingListItem to an API response.
func shoppingListItemToResponse(item *shopping.ShoppingListItem) api.ShoppingListEntryResponse {
	r := api.ShoppingListEntryResponse{
		ID:       item.ID,
		ItemID:   item.ItemID,
		Quantity: item.Quantity,
		Source:   item.Source,
	}
	if item.PurchasedAt != nil {
		ts := item.PurchasedAt.Format(time.RFC3339)
		r.PurchasedAt = &ts
	}
	r.Group = listmodel.GroupResponse(item)
	return r
}
