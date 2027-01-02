package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ShoppingListExportHandler handles POST /api/shopping-list/export.
// It sends the staged cart. It does not recompute the supply plan, so a
// quantity the owner changed is the quantity that is sent. A request that
// names a different product for a line is refused. With no configured
// provider the call still returns the staged lines and confirms nothing.
type ShoppingListExportHandler struct {
	ShoppingList shoppingListReader
	Coalescer    *shopping.ListCoalescer
	Pantry       pantryLister
	Provisioner  cart.Provisioner
	Ledger       *cart.Ledger
	Registry     *cart.Registry
	Connections  *connection.Directory
	Credentials  *appcred.Vault
	Env          ProviderEnv
	DB           *sql.DB
	Now          func() time.Time
}

func (h *ShoppingListExportHandler) now() time.Time {
	if h.Now != nil {
		return h.Now()
	}
	return time.Now()
}

// prepareCart restarts the provider's cart when asked (fresh) or when the cart
// started more than cartRestartAfter ago, and says whether this send starts a
// new cart.
func (h *ShoppingListExportHandler) prepareCart(ctx context.Context, scope tenant.Scope, providerID cart.ProviderID, fresh bool) (startedNew bool, reason string, err error) {
	if h.DB == nil || h.Ledger == nil {
		return false, "", nil
	}
	now := h.now()
	state, err := cart.ReadCartState(ctx, h.DB, scope, providerID)
	if err != nil {
		return false, "", err
	}
	switch {
	case fresh:
	case state.Stale(now, cartRestartAfter):
		reason = cart.RestartStale
	default:
		entries, err := h.Ledger.ListForProvider(ctx, scope, providerID)
		if err != nil {
			return false, "", err
		}
		if cart.LedgerSentLines(entries) == 0 {
			return true, state.RestartReason, nil
		}
		return false, "", nil
	}
	tx, err := h.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, "", err
	}
	defer tx.Rollback()
	if err := h.Ledger.ResetForProviderTx(ctx, scope, tx, providerID, reason, now); err != nil {
		return false, "", err
	}
	if err := tx.Commit(); err != nil {
		return false, "", err
	}
	return true, reason, nil
}

func (h *ShoppingListExportHandler) recordSend(ctx context.Context, scope tenant.Scope, providerID cart.ProviderID) error {
	if h.DB == nil {
		return nil
	}
	tx, err := h.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := cart.RecordSendTx(ctx, scope, tx, providerID, h.now()); err != nil {
		return err
	}
	return tx.Commit()
}

func (h *ShoppingListExportHandler) householdCredentialsConfigured(ctx context.Context, scope tenant.Scope, providerID cart.ProviderID) (bool, error) {
	if providerID == "" {
		return false, nil
	}
	if h.Credentials != nil {
		has, err := h.Credentials.HasApp(ctx, scope, string(providerID))
		if err != nil {
			return false, err
		}
		if has {
			return true, nil
		}
	}
	return false, nil
}

func (h *ShoppingListExportHandler) anyExportCredentials(ctx context.Context, scope tenant.Scope) (bool, error) {
	if h.Registry == nil {
		return false, nil
	}
	for _, id := range h.Registry.List() {
		ok, err := h.householdCredentialsConfigured(ctx, scope, id)
		if err != nil {
			return false, err
		}
		if ok {
			return true, nil
		}
	}
	return false, nil
}

func (h *ShoppingListExportHandler) registryConfiguredCount() int {
	if h.Registry == nil {
		return 0
	}
	n := 0
	for _, id := range h.Registry.List() {
		if h.Registry.CredentialsConfigured(id) {
			n++
		}
	}
	return n
}

type shoppingListExportRequest struct {
	Provider   string            `json:"provider"`
	ItemIDs    []string          `json:"itemIds"`
	UseItemIDs map[string]string `json:"useItemIds"`
	Fresh      bool              `json:"fresh,omitempty"`
}

type exportedItemResponse struct {
	ItemID   string `json:"itemId"`
	Name     string `json:"name"`
	Quantity int    `json:"quantity"`
}

type ProvisionEntry struct {
	EntryID       string `json:"entryId"`
	ItemID        string `json:"itemId"`
	Name          string `json:"name"`
	Quantity      int    `json:"quantity"`
	Outcome       string `json:"outcome"`
	OutcomeReason string `json:"outcomeReason,omitempty"`
	Detail        string `json:"detail,omitempty"`
}

type shoppingListExportResponse struct {
	Provider          string                 `json:"provider,omitempty"`
	Exported          int                    `json:"exported"`
	AddedCount        int                    `json:"addedCount"`
	SentCount         int                    `json:"sentCount"`
	SkippedCount      int                    `json:"skippedCount"`
	FailedCount       int                    `json:"failedCount"`
	UnknownCount      int                    `json:"unknownCount"`
	ReconnectRequired bool                   `json:"reconnectRequired,omitempty"`
	FailedItems       []string               `json:"failedItems,omitempty"`
	UnknownItems      []string               `json:"unknownItems,omitempty"`
	Entries           []ProvisionEntry       `json:"entries,omitempty"`
	Results           []provisionResultEntry `json:"results"`
	Handoff           *HandoffResponse       `json:"handoff,omitempty"`
	Items             []exportedItemResponse `json:"items,omitempty"`
	StartedNewCart    bool                   `json:"startedNewCart"`
	RestartReason     string                 `json:"restartReason,omitempty" tstype:"'put_away' | 'stale'"`
}

type HandoffResponse struct {
	URL     string `json:"url,omitempty"`
	Expires string `json:"expires,omitempty"`
}

func (h *ShoppingListExportHandler) Handle(req Request[shoppingListExportRequest, struct{}]) (*shoppingListExportResponse, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return nil, InternalError(err)
	}
	if err := h.awaitFreshList(req.Context, scope); err != nil {
		return nil, err
	}

	provision, err := listmodel.LoadSnapshot(req.Context, scope, h.Pantry, h.ShoppingList)
	if err != nil {
		return nil, InternalError(err)
	}
	lineCtx, err := listmodel.LoadLineStoreContext(req.Context, h.DB, scope)
	if err != nil {
		return nil, InternalError(err)
	}
	products := listmodel.ProductIDByItemID(provision.Items)
	scoped := exportScopeFromItemIDs(req.Body.ItemIDs)

	if err := validateExportItemIDs(provision, scoped); err != nil {
		return nil, err
	}
	if err := validateUseItemIDsSwap(provision, req.Body.UseItemIDs); err != nil {
		return nil, err
	}

	providerID := cart.ProviderID(req.Body.Provider)
	providerInferred := false
	if providerID == "" && req.Body.Provider == "" {
		if id, ok := listmodel.SoleConfiguredProvider(req.Context, scope, h.Registry, h.Credentials); ok {
			providerID = cart.ProviderID(id)
			providerInferred = true
		}
	}
	gate := listmodel.ProviderGate(req.Context, scope, h.Registry, h.Credentials)
	if err := validateScopedExportCart(provision, lineCtx, string(providerID), scoped, products, gate); err != nil {
		return nil, err
	}
	if string(providerID) == krogerProviderID && h.Env.Disabled {
		return nil, StoreDisabled()
	}

	planned, err := planExportLines(provision, lineCtx, string(providerID), products, scoped, gate)
	if err != nil {
		return nil, err
	}

	provider, early, err := h.resolveExportProvider(req.Context, scope, req.Body.Provider, providerID, providerInferred, planned)
	if err != nil {
		return nil, err
	}
	if early != nil {
		return early, nil
	}
	caps := provider.Capabilities()

	filter, restart := h.exportFilter(scope, providerID, req.Body.Fresh, lineCtx, scoped, gate)
	report, err := h.Provisioner.Provision(cart.WithProvisionFilter(req.Context, filter), scope, providerID)
	if err != nil {
		return nil, provisionFailure(err, provider.DisplayName())
	}

	entries, results, failedItems, unknownItems, counts := buildProvisionExportViews(report.Entries, caps.Confirmation)

	if counts.AddedCount+counts.SentCount > 0 {
		if err := h.recordSend(req.Context, scope, providerID); err != nil {
			return nil, InternalError(err)
		}
	}

	var handoff *HandoffResponse
	if report.Handoff != nil && report.Handoff.URL != "" {
		handoff = &HandoffResponse{
			URL:     report.Handoff.URL,
			Expires: "30 minutes from now",
		}
	}

	return &shoppingListExportResponse{
		Provider:          string(providerID),
		Exported:          report.Confirmed,
		AddedCount:        counts.AddedCount,
		SentCount:         counts.SentCount,
		SkippedCount:      counts.SkippedCount,
		FailedCount:       counts.FailedCount,
		UnknownCount:      counts.UnknownCount,
		ReconnectRequired: report.ReconnectRequired,
		FailedItems:       failedItems,
		UnknownItems:      unknownItems,
		Entries:           entries,
		Results:           results,
		Handoff:           handoff,
		Items:             planned,
		StartedNewCart:    restart.startedNew,
		RestartReason:     restart.reason,
	}, nil
}

// cartRestart records whether the send started a new cart, and why.
type cartRestart struct {
	startedNew bool
	reason     string
}

// exportFilter limits the send to lines that may go to providerID. The cart
// restart runs as its BeforeSend, inside the send's in-flight slot, so a send
// refused as already in progress leaves the ledger untouched.
func (h *ShoppingListExportHandler) exportFilter(scope tenant.Scope, providerID cart.ProviderID, fresh bool, lineCtx *store.LineStoreContext, scoped map[string]struct{}, gate store.ProviderGate) (*cart.ProvisionFilter, *cartRestart) {
	restart := &cartRestart{}
	return &cart.ProvisionFilter{
		ScopedItemIDs: scoped,
		CanSendToCart: func(itemID, productID string, runStoreID *string) bool {
			row := shopping.ShoppingListItem{ItemID: itemID, RunStoreID: runStoreID}
			return listmodel.LineCanSendToCart(lineCtx, row, productID, string(providerID), nil, gate)
		},
		BeforeSend: func(ctx context.Context) error {
			var err error
			restart.startedNew, restart.reason, err = h.prepareCart(ctx, scope, providerID, fresh)
			return err
		},
	}, restart
}

// provisionFailure maps a cart engine error to the response error the client sees.
func provisionFailure(err error, providerName string) error {
	var conflict *cart.ProvisionConflict
	if errors.As(err, &conflict) {
		return Conflict(conflict.Reason)
	}
	var reconnect *cart.ErrReconnectRequired
	if errors.As(err, &reconnect) {
		return ReconnectRequired(providerName)
	}
	// ErrProviderUnavailable is not returned by the engine after W2 T2; kept for stable 502 handling.
	var unavailable *cart.ErrProviderUnavailable
	if errors.As(err, &unavailable) {
		return ProviderUnavailable(providerName)
	}
	var storeAuth *cart.ErrStoreAuth
	if errors.As(err, &storeAuth) {
		return ProviderUnavailable(providerName)
	}
	return InternalError(err)
}

// awaitFreshList waits for pending list edits to land, retrying briefly
// before giving up with a stale-list error.
func (h *ShoppingListExportHandler) awaitFreshList(ctx context.Context, scope tenant.Scope) error {
	if h.Coalescer == nil || h.Coalescer.Drain(ctx, scope.HouseholdID(), listmodel.DrainTimeout) {
		return nil
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if h.Coalescer.Drain(ctx, scope.HouseholdID(), 50*time.Millisecond) {
			return nil
		}
	}
	return ListStale()
}

// resolveExportProvider checks that the provider can receive the export. A
// non-nil early response means the export is a no-op report and nothing is sent.
func (h *ShoppingListExportHandler) resolveExportProvider(ctx context.Context, scope tenant.Scope, requested string, providerID cart.ProviderID, providerInferred bool, planned []exportedItemResponse) (cart.Provider, *shoppingListExportResponse, error) {
	noop := func(provider string) *shoppingListExportResponse {
		return &shoppingListExportResponse{Provider: provider, Exported: 0, Results: []provisionResultEntry{}, Items: planned}
	}
	// No configured provider: the historical no-op report. Naming an unknown
	// or unconfigured provider is still an error, so a client can tell those
	// apart from "nothing was sent". The planned lines stay on the response
	// so the cart can be checked before a retailer is connected.
	if h.Registry == nil {
		if requested != "" {
			return nil, nil, BadRequest(fmt.Sprintf("provider %q is not registered", requested))
		}
		return nil, noop(string(providerID)), nil
	}
	anyConfigured, err := h.anyExportCredentials(ctx, scope)
	if err != nil {
		return nil, nil, InternalError(err)
	}
	if !anyConfigured {
		if requested != "" {
			provider, ok := h.Registry.Get(providerID)
			if !ok {
				return nil, nil, BadRequest(fmt.Sprintf("provider %q is not registered", providerID))
			}
			hasApp, err := h.householdCredentialsConfigured(ctx, scope, providerID)
			if err != nil {
				return nil, nil, InternalError(err)
			}
			if !hasApp {
				return nil, nil, Conflict(fmt.Sprintf("%s is not configured", provider.DisplayName()))
			}
		}
		return nil, noop(string(providerID)), nil
	}
	if providerID == "" && requested == "" {
		if h.registryConfiguredCount() > 1 {
			return nil, nil, BadRequest(`provider "" is not registered`)
		}
		return nil, noop(""), nil
	}

	provider, ok := h.Registry.Get(providerID)
	if !ok || providerID == "" {
		named := string(providerID)
		if named == "" {
			named = requested
		}
		return nil, nil, BadRequest(fmt.Sprintf("provider %q is not registered", named))
	}
	configured, err := h.householdCredentialsConfigured(ctx, scope, providerID)
	if err != nil {
		return nil, nil, InternalError(err)
	}
	if !configured {
		return nil, nil, Conflict(fmt.Sprintf("%s is not configured", provider.DisplayName()))
	}
	if provider.Capabilities().Auth == cart.AuthNone {
		return provider, nil, nil
	}
	if h.Connections == nil {
		if providerInferred {
			return nil, noop(string(providerID)), nil
		}
		return nil, nil, Conflict(fmt.Sprintf("%s is not connected", provider.DisplayName()))
	}
	conn, err := h.Connections.Read(ctx, scope, string(providerID))
	if err != nil {
		return nil, nil, InternalError(err)
	}
	if conn == nil || conn.State != connection.StateConnected {
		if providerInferred {
			return nil, noop(string(providerID)), nil
		}
		return nil, nil, ReconnectRequired(provider.DisplayName())
	}
	return provider, nil, nil
}

// planExportLines copies the staged lines. Naming a different product for a
// line is refused; the group swap already changes the staged row itself.
func planExportLines(provision shoppingProvision, lineCtx *store.LineStoreContext, providerID string, products map[string]string, scoped map[string]struct{}, gate store.ProviderGate) ([]exportedItemResponse, error) {
	planned := make([]exportedItemResponse, 0, len(provision.Rows))
	for _, entry := range provision.Rows {
		if scoped != nil {
			if _, ok := scoped[entry.ItemID]; !ok {
				continue
			}
		}
		if providerID != "" {
			if !listmodel.LineCanSendToCart(lineCtx, entry, products[entry.ItemID], providerID, nil, gate) {
				continue
			}
		}
		planned = append(planned, exportedItemResponse{
			ItemID:   entry.ItemID,
			Name:     itemName(provision.Needs, entry.ItemID),
			Quantity: entry.Quantity,
		})
	}
	if len(planned) == 0 {
		return nil, nil
	}
	return planned, nil
}
