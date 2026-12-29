package server

import (
	"context"
	"database/sql"
	"strings"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ShoppingListGetHandler handles GET /api/shopping-list.
type ShoppingListGetHandler struct {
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

func (h *ShoppingListGetHandler) Handle(req Request[struct{}, struct{}]) (changeView, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return changeView{}, InternalError(err)
	}
	statusMode := req.RawRequest != nil && strings.TrimSpace(req.RawRequest.URL.Query().Get("status")) == "1"
	since := ""
	if req.RawRequest != nil {
		since = strings.TrimSpace(req.RawRequest.URL.Query().Get("since"))
	}
	asm := listmodel.Assembler{
		Coalescer: h.Coalescer, Supply: h.Supply, SupplyRead: supply.Open(h.ReadDB),
		Shopping: h.Shopping, Pantry: h.Pantry, Ledger: h.Ledger, Registry: h.Registry,
		Adjustments: h.Adjustments, Credentials: h.Credentials, DB: h.DB, ReadDB: h.ReadDB,
		ConnectionDir: h.ConnectionDir, StoreDisabled: h.ProviderEnv.Disabled,
		ViewerIsOwner: func(ctx context.Context, householdID string) (bool, error) {
			return viewerIsHouseholdOwner(ctx, h.Auth, householdID)
		},
	}
	if h.Shopping == nil {
		if s, ok := h.ShoppingList.(*shopping.Store); ok {
			asm.Shopping = s
		}
	}
	built, err := asm.Assemble(req.Context, scope, providerQuery(req), statusMode)
	if err != nil {
		return changeView{}, err
	}
	if built.Items == nil {
		built.Items = []api.ShoppingListEntryResponse{}
	}
	if statusMode && since == "" {
		items := built.StatusItems
		if items == nil {
			items = []api.ShoppingListStatusEntryResponse{}
		}
		body := api.ShoppingListStatusResponse{
			Cursor: built.Cursor, ListStale: built.ListStale, Items: items,
			OffList: built.OffList, Stores: built.Stores, AttentionGroups: built.AttentionGroups,
			StoreDisabled: built.StoreDisabled, LastTripEndedAt: built.LastTripEndedAt, LastTripEndedBy: built.LastTripEndedBy,
			Cart: built.Cart,
		}
		return changeView{Items: body, StatusEnvelope: true}, nil
	}
	view, err := viewChanges(req.Context, listmodel.ReaderOr(h.ReadDB, h.DB), scope.HouseholdID(), "list", since, "items", built.Items)
	if err != nil {
		return changeView{}, InternalError(err)
	}
	if statusMode && view.Changed && since != "" {
		items := built.StatusItems
		if items == nil {
			items = []api.ShoppingListStatusEntryResponse{}
		}
		body := api.ShoppingListStatusResponse{
			Cursor: built.Cursor, ListStale: built.ListStale, Items: items,
			OffList: built.OffList, Stores: built.Stores, AttentionGroups: built.AttentionGroups,
			StoreDisabled: built.StoreDisabled, LastTripEndedAt: built.LastTripEndedAt, LastTripEndedBy: built.LastTripEndedBy,
			Cart: built.Cart,
		}
		view.Items = body
		view.StatusEnvelope = true
		view.Key = "envelope"
	}
	if !statusMode {
		view.ListStale = built.ListStale
	}
	return view, nil
}

// providerQuery is the provider the caller named in the query string, if any.
func providerQuery(req Request[struct{}, struct{}]) string {
	if req.RawRequest == nil {
		return ""
	}
	return req.RawRequest.URL.Query().Get("provider")
}
