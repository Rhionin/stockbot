package server

import (
	"context"
	"database/sql"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ShoppingListSummaryHandler handles GET /api/shopping-list/summary.
type ShoppingListSummaryHandler struct {
	ShoppingList shoppingListReader
	Pantry       pantryLister
	Ledger       *cart.Ledger
	Registry     *cart.Registry
	Adjustments  interface {
		GetAdjustment(ctx context.Context, scope tenant.Scope, entryID, providerID string) (*shopping.Adjustment, error)
	}
	Credentials *appcred.Vault
	DB          *sql.DB
	ReadDB      *sql.DB
	Supply      *supply.Service
	Coalescer   *shopping.ListCoalescer
	Shopping    *shopping.Store

	ConnectionDir *connection.Directory
	ProviderEnv   ProviderEnv
	Auth          *auth.Service
}

func (h *ShoppingListSummaryHandler) Handle(req Request[struct{}, struct{}]) (ShoppingListSummaryResponse, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return ShoppingListSummaryResponse{}, InternalError(err)
	}
	asm := listAssembler{
		Coalescer: h.Coalescer, Supply: h.Supply, SupplyRead: supply.Open(h.ReadDB),
		Shopping: h.Shopping, Pantry: h.Pantry, Ledger: h.Ledger, Registry: h.Registry,
		Adjustments: h.Adjustments, Credentials: h.Credentials, DB: h.DB, ReadDB: h.ReadDB,
		ConnectionDir: h.ConnectionDir, ProviderEnv: h.ProviderEnv, Auth: h.Auth,
	}
	if h.Shopping == nil {
		if s, ok := h.ShoppingList.(*shopping.Store); ok {
			asm.Shopping = s
		}
	}
	built, err := asm.assembleShoppingListReplan(req, scope, true)
	if err != nil {
		return ShoppingListSummaryResponse{}, err
	}
	short := listmodel.CountShortNowStatus(built.StatusItems)
	attention := 0
	for _, g := range built.AttentionGroups {
		attention += g.Count
	}
	return ShoppingListSummaryResponse{
		ShortNow: short, NeedsAttention: attention, NotOnList: listmodel.CountNotOnList(built.OffList),
		Cursor: built.Cursor, ListStale: built.ListStale, AttentionGroups: built.AttentionGroups,
		LastTripEndedAt: built.LastTripEndedAt, LastTripEndedBy: built.LastTripEndedBy, StoreDisabled: built.StoreDisabled,
	}, nil
}
