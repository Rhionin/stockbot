package api

import (
	"github.com/Rhionin/stockbot/internal/cart"
)

// ShoppingListSendResultRow is one line of GET /api/shopping-list/send-results.
type ShoppingListSendResultRow struct {
	ItemID      string            `json:"itemId"`
	EntryID     *string           `json:"entryId"`
	ProviderID  string            `json:"providerId"`
	Status      cart.PublicStatus `json:"status"`
	Reason      cart.PublicReason `json:"reason,omitempty"`
	Quantity    int               `json:"quantity"`
	AttemptedAt string            `json:"attemptedAt"`
}
