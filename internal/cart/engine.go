// Package cart provides provider-agnostic provisioning capability types and interfaces.
package cart

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/consumption"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// ReplenishmentMode identifies the shopping list calculation mode.
type ReplenishmentMode string

const (
	ReplenishMode ReplenishmentMode = "replenish"
	TargetMode    ReplenishmentMode = "target"
)

// Valid returns true if the mode is a valid value.
func (m ReplenishmentMode) Valid() bool {
	return m == ReplenishMode || m == TargetMode
}

// Engine implements the provisioning operation.
// It coordinates the flow from shopping list → identities → batches → provider → ledger.
type Engine struct {
	mu       sync.Mutex
	inFlight map[inFlightKey]struct{} // one provisioning operation at a time per household and provider

	registry        *Registry
	ledger          *Ledger
	tokenBroker     *connection.TokenBroker
	shoppingList    *shopping.Store
	pantry          inventory.Pantry
	consumptionLog  consumption.Log
	catalog         product.Catalog
	credentialVault *appcred.Vault
	resultRecorder  SendResultRecorder
}

// SendResultRecorder persists line send outcomes after Provision.
type SendResultRecorder interface {
	Record(ctx context.Context, scope tenant.Scope, providerID ProviderID, confirm ConfirmationCapability, outcomes []EntryOutcome) error
}

// NewEngine creates a new provisioning engine.
func NewEngine(registry *Registry, ledger *Ledger, tokenBroker *connection.TokenBroker) *Engine {
	return &Engine{
		registry:    registry,
		ledger:      ledger,
		tokenBroker: tokenBroker,
		inFlight:    make(map[inFlightKey]struct{}),
	}
}

// SetShoppingList sets the shopping list store.
func (e *Engine) SetShoppingList(shoppingList *shopping.Store) {
	e.shoppingList = shoppingList
}

// SetPantry sets the pantry.
func (e *Engine) SetPantry(pantry inventory.Pantry) {
	e.pantry = pantry
}

// SetConsumptionLog sets the consumption log.
func (e *Engine) SetConsumptionLog(consumptionLog consumption.Log) {
	e.consumptionLog = consumptionLog
}

// SetCatalog sets the product catalog.
func (e *Engine) SetCatalog(catalog product.Catalog) {
	e.catalog = catalog
}

// SetCredentialVault supplies per-household app credentials for OAuth refresh.
func (e *Engine) SetCredentialVault(vault *appcred.Vault) {
	e.credentialVault = vault
}

// SetResultRecorder wires send-outcome persistence for Provision.
func (e *Engine) SetResultRecorder(recorder SendResultRecorder) {
	e.resultRecorder = recorder
}

func batchFailureNeedsReconnect(result ProvisionResult, err error) bool {
	if CartResponseNeedsReconnect(result.Status) {
		return true
	}
	return OAuthFailureReason(err) == ReasonReconnectRequired
}

func batchFailureIsIndeterminate(result ProvisionResult, err error) bool {
	if result.Disposition == DispositionIndeterminate {
		return true
	}
	if err == nil {
		return false
	}
	if batchFailureNeedsReconnect(result, err) {
		return false
	}
	return result.Status >= 500 || result.Status == 0
}

const (
	requestIncompleteDetail = "The store did not confirm this item."
	lineNotSentDetail       = "This line was not sent."
)

func appendProvisionOutcomes(outcomes []EntryOutcome, req ProvisionRequest, outcome Outcome, reason OutcomeReason, detail string) []EntryOutcome {
	for _, line := range req.Lines {
		for _, item := range line.Accounts {
			outcomes = append(outcomes, EntryOutcome{
				EntryID:  item.EntryID,
				ItemID:   item.ItemID,
				Name:     item.Name,
				Quantity: item.Quantity,
				Outcome:  outcome,
				Reason:   reason,
				Detail:   detail,
			})
		}
	}
	return outcomes
}

func wholeRequestProvisionError(providerID ProviderID, confirmedCount int, result ProvisionResult, err error) error {
	if confirmedCount > 0 || err == nil {
		return nil
	}
	if batchFailureNeedsReconnect(result, err) {
		return &ErrReconnectRequired{Provider: providerID, Err: err}
	}
	var tokenErr *OAuthTokenError
	if !errors.As(err, &tokenErr) {
		return nil
	}
	if OAuthFailureReason(err) == ReasonReconnectRequired {
		return &ErrReconnectRequired{Provider: providerID, Err: err}
	}
	return &ErrStoreAuth{Provider: providerID, Err: err}
}

func (e *Engine) markConnectionReauthRequired(ctx context.Context, scope tenant.Scope, providerID ProviderID) error {
	if e.tokenBroker == nil || e.tokenBroker.Directory == nil {
		return nil
	}
	conn, err := e.tokenBroker.Directory.Read(ctx, scope, string(providerID))
	if err != nil {
		return err
	}
	return e.tokenBroker.MarkReauthRequired(ctx, scope, string(providerID), conn)
}

// getComputedEntries reads the staged cart with ledger-net quantities.
// It does not recompute the supply plan, so a quantity the owner changed
// is the quantity sent. An adjustment, when one is stored for this provider,
// replaces that quantity for this operation only.
func (e *Engine) getComputedEntries(ctx context.Context, scope tenant.Scope, providerID ProviderID) ([]ResolvedItem, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	pantryItems, err := e.pantry.ListItems(ctx, scope)
	if err != nil {
		return nil, fmt.Errorf("failed to list pantry items: %w", err)
	}
	ledger, err := e.ledger.ListForProvider(ctx, scope, providerID)
	if err != nil {
		return nil, fmt.Errorf("failed to list ledger: %w", err)
	}
	if e.shoppingList == nil {
		return nil, fmt.Errorf("shopping list store is not configured")
	}
	active, err := e.shoppingList.ListUnpurchased(ctx, scope)
	if err != nil {
		return nil, err
	}

	itemNames := make(map[string]string, len(pantryItems))
	itemProductIDs := make(map[string]string, len(pantryItems))
	for _, item := range pantryItems {
		itemProductIDs[item.ID] = item.ProductID
		name := "Unknown"
		if item.Product != nil && item.Product.Name != "" {
			name = item.Product.Name
		}
		itemNames[item.ID] = name
	}

	filter, hasFilter := ProvisionFilterFromContext(ctx)

	var result []ResolvedItem
	for _, entry := range active {
		productID := itemProductIDs[entry.ItemID]
		if hasFilter && filter.CanSendToCart != nil {
			if !filter.CanSendToCart(entry.ItemID, productID, entry.RunStoreID) {
				continue
			}
		}
		if hasFilter && filter.ScopedItemIDs != nil {
			if _, ok := filter.ScopedItemIDs[entry.ItemID]; !ok {
				continue
			}
		}
		qty := entry.Quantity - ledger[entry.ItemID].Requested
		if qty < 0 {
			qty = 0
		}
		adjustment, err := e.shoppingList.GetAdjustment(ctx, scope, entry.ID, string(providerID))
		if err != nil {
			return nil, fmt.Errorf("failed to read adjustment: %w", err)
		}
		if adjustment != nil {
			qty = adjustment.Quantity
		}
		if qty < 1 {
			continue
		}
		itemID := entry.ItemID
		name := itemNames[itemID]
		if name == "" {
			name = "Unknown"
		}
		result = append(result, ResolvedItem{
			EntryID:   entry.ID,
			ItemID:    itemID,
			ProductID: itemProductIDs[itemID],
			Name:      name,
			Quantity:  qty,
		})
	}
	return result, nil
}

func (e *Engine) householdPushModality(ctx context.Context, scope tenant.Scope, providerID ProviderID) string {
	if e.credentialVault == nil {
		return ""
	}
	saved, ok, err := e.credentialVault.Load(ctx, scope, string(providerID))
	if err != nil || !ok {
		return ""
	}
	mod := strings.ToUpper(strings.TrimSpace(saved.Modality))
	if mod == "PICKUP" || mod == "DELIVERY" {
		return mod
	}
	return ""
}

// exchangeRefresh asks the provider's OAuth flow for a new access token.
func (e *Engine) exchangeRefresh(ctx context.Context, scope tenant.Scope, provider Provider) func(refreshToken string) (string, string, time.Duration, error) {
	return func(refreshToken string) (string, string, time.Duration, error) {
		if appRefresh, ok := provider.(AppBoundOAuthRefresh); ok && e.credentialVault != nil {
			conn, err := e.tokenBroker.Directory.Read(ctx, scope, string(provider.ID()))
			if err != nil {
				return "", "", 0, err
			}
			saved, _, err := connection.AppFor(ctx, e.credentialVault, scope, conn)
			if err != nil {
				return "", "", 0, err
			}
			tokenSet, err := appRefresh.RefreshAccessTokenForHouseholdApp(ctx, HouseholdAppOAuth{
				ClientID:     saved.ClientID,
				ClientSecret: saved.ClientSecret,
				RedirectURI:  saved.RedirectURI,
				Modality:     saved.Modality,
			}, refreshToken)
			if err != nil {
				return "", "", 0, err
			}
			return tokenSet.AccessToken, tokenSet.RefreshToken, tokenSet.ExpiresIn, nil
		}
		flow, ok := provider.(OAuthFlow)
		if !ok {
			return "", "", 0, fmt.Errorf("this provider cannot refresh an access token")
		}
		tokenSet, err := flow.RefreshAccessToken(ctx, refreshToken)
		if err != nil {
			return "", "", 0, err
		}
		return tokenSet.AccessToken, tokenSet.RefreshToken, tokenSet.ExpiresIn, nil
	}
}

// resolveIdentities resolves identities for each entry.
func (e *Engine) resolveIdentities(ctx context.Context, scope tenant.Scope, provider Provider, caps Capabilities, providerID ProviderID, entries []ResolvedItem) ([]ResolvedItem, []ResolvedItem, error) {
	var resolved, unresolved []ResolvedItem

	// Check if provider implements DerivedIdentity or LookedUpIdentity
	var derivedIdentity DerivedIdentity
	var lookedUpIdentity LookedUpIdentity
	var hasDerived bool
	var hasLookedUp bool

	if caps := provider.Capabilities(); caps.Identity == IdentityDerived {
		if di, ok := provider.(DerivedIdentity); ok {
			derivedIdentity = di
			hasDerived = true
		}
	} else if caps.Identity == IdentityLookedUp {
		if lu, ok := provider.(LookedUpIdentity); ok {
			lookedUpIdentity = lu
			hasLookedUp = true
		}
	}

	for _, entry := range entries {
		// Barcodes key on the product (products.id), not the pantry item.
		barcodes, err := e.catalog.ListBarcodesForProduct(ctx, scope, entry.ProductID)
		if err != nil {
			return nil, nil, fmt.Errorf("failed to list barcodes for %s: %w", entry.ProductID, err)
		}
		if len(barcodes) == 0 {
			// A product marked "no barcode by design" cannot reach the cart, so
			// it stays on the list without a send result.
			byDesign, err := e.catalog.HasNoBarcode(ctx, scope, entry.ProductID)
			if err != nil {
				return nil, nil, fmt.Errorf("failed to read product %s: %w", entry.ProductID, err)
			}
			if byDesign {
				continue
			}
		}

		// Try each barcode until we find a valid identity
		var identity ProductIdentity
		found := false

		if hasDerived {
			for _, barcode := range barcodes {
				id, ok := derivedIdentity.DeriveIdentity(barcode)
				if ok {
					identity = id
					found = true
					break
				}
			}
		} else if hasLookedUp {
			// For looked_up, we need to call the provider's LookUpIdentity
			// Get credential based on auth type
			var cred Credential
			if caps.Auth == AuthNone {
				cred = NoCredential{}
			} else if caps.Auth == AuthOAuth2 {
				token, err := e.tokenBroker.AccessToken(ctx, scope, string(providerID), e.exchangeRefresh(ctx, scope, provider))
				if err != nil {
					unresolved = append(unresolved, entry)
					continue
				}
				cred = NewBearerCredential(token)
			}

			for _, barcode := range barcodes {
				id, ok, err := lookedUpIdentity.LookUpIdentity(ctx, cred, barcode)
				if err != nil {
					continue
				}
				if ok {
					identity = id
					found = true
					break
				}
			}
		}

		if found {
			entry.Identity = identity
			resolved = append(resolved, entry)
		} else {
			if len(barcodes) == 0 {
				entry.UnresolvedReason = ReasonNoUPC
			} else {
				entry.UnresolvedReason = ReasonNoMatch
			}
			unresolved = append(unresolved, entry)
		}
	}

	return resolved, unresolved, nil
}

// batchRequests groups resolved items into batches based on identity.
func (e *Engine) batchRequests(providerID ProviderID, items []ResolvedItem, caps Capabilities) []ProvisionRequest {
	// Group by identity
	groups := make(map[ProductIdentity][]ResolvedItem)
	for _, item := range items {
		groups[item.Identity] = append(groups[item.Identity], item)
	}

	// Build lines
	var lines []ProvisionLine
	for identity, group := range groups {
		var totalQty int
		for _, item := range group {
			totalQty += item.Quantity
			if totalQty > 999 {
				totalQty = 999
			}
		}

		lines = append(lines, ProvisionLine{
			Identity: identity,
			Quantity: totalQty,
			Accounts: group,
		})
	}

	// Slice into batches of at most the provider's registered batch size.
	var batches []ProvisionRequest
	batchLimit := 50
	if e.registry != nil {
		if n := e.registry.BatchSize(providerID); n > 0 {
			batchLimit = n
		}
	}

	for len(lines) > 0 {
		batchSize := batchLimit
		if len(lines) < batchSize {
			batchSize = len(lines)
		}

		batchLines := make([]ProvisionLine, batchSize)
		copy(batchLines, lines[:batchSize])
		lines = lines[batchSize:]

		batches = append(batches, ProvisionRequest{
			Provider: providerID,
			Lines:    batchLines,
		})
	}

	return batches
}

// updateLedgerAndAdjustments advances the ledger and clears adjustments for
// every line of an accepted request, atomically in one transaction.
func (e *Engine) updateLedgerAndAdjustments(ctx context.Context, scope tenant.Scope, providerID ProviderID, req ProvisionRequest) error {
	if err := scope.Require(); err != nil {
		return err
	}
	// Create a transaction
	tx, err := e.ledger.db.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	now := time.Now().UTC()

	for _, line := range req.Lines {
		// Advance each accounted item by its own quantity. The boundary the
		// operation computed against stays put; a missing row starts at now.
		for _, item := range line.Accounts {
			boundary, ok, err := e.ledger.boundaryTx(ctx, scope, tx, providerID, item.ItemID)
			if err != nil {
				return fmt.Errorf("failed to read ledger boundary: %w", err)
			}
			if !ok {
				boundary = now
			}
			if _, err := e.ledger.AdvanceTx(ctx, scope, tx, providerID, item.ItemID, item.Quantity, boundary); err != nil {
				return fmt.Errorf("failed to advance ledger: %w", err)
			}
			if err := e.shoppingList.ClearAdjustmentTx(ctx, scope, tx, item.EntryID, string(providerID)); err != nil {
				return fmt.Errorf("failed to clear adjustment for %s: %w", item.EntryID, err)
			}
		}
	}

	return tx.Commit()
}
