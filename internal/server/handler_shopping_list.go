package server

import (
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/shopping"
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
	r.Group = shoppingGroupResponse(item)
	return r
}

func shoppingGroupResponse(item *shopping.ShoppingListItem) *api.ShoppingListGroupResponse {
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
