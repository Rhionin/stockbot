package server

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ShoppingListBoughtHandler handles GET /api/shopping-list/bought: the lines
// marked bought this trip, so the household can move one back to the list.
type ShoppingListBoughtHandler struct {
	ShoppingList interface {
		ListBoughtThisTrip(ctx context.Context, scope tenant.Scope) ([]shopping.BoughtLine, error)
	}
	DB     *sql.DB
	ReadDB *sql.DB
}

func (h *ShoppingListBoughtHandler) Handle(req Request[struct{}, struct{}]) (*api.ShoppingListBoughtResponse, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return nil, InternalError(err)
	}
	lines, err := h.ShoppingList.ListBoughtThisTrip(req.Context, scope)
	if err != nil {
		return nil, InternalError(err)
	}
	db := h.ReadDB
	if db == nil {
		db = h.DB
	}
	lineCtx, err := store.LoadLineStoreContext(req.Context, db, scope)
	if err != nil {
		return nil, InternalError(err)
	}
	out := api.ShoppingListBoughtResponse{Items: make([]api.ShoppingListBoughtLine, 0, len(lines))}
	for _, line := range lines {
		out.Items = append(out.Items, api.ShoppingListBoughtLine{
			ID: line.ID, ItemID: line.ItemID, GroupID: line.GroupID, Name: line.Name,
			Quantity: line.Quantity, Source: line.Source,
			PurchasedAt: line.PurchasedAt.UTC().Format(time.RFC3339),
			StoreIDs:    lineCtx.EffectiveStoreIDs(line.ProductID),
		})
	}
	return &out, nil
}
