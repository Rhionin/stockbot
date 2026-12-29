package listmodel

import (
	"context"
	"database/sql"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func registryRegistered(registry *cart.Registry) store.ProviderRegistered {
	if registry == nil {
		return func(string) bool { return false }
	}
	return func(id string) bool {
		_, ok := registry.Get(cart.ProviderID(id))
		return ok
	}
}

// CredentialVault says whether a household has saved its own provider app credentials.
type CredentialVault interface {
	HasApp(ctx context.Context, scope tenant.Scope, providerID string) (bool, error)
}

// ProviderConfigured says whether the household has app credentials for providerID.
func ProviderConfigured(ctx context.Context, scope tenant.Scope, providerID string, vault CredentialVault) (bool, error) {
	if providerID == "" || vault == nil {
		return false, nil
	}
	return vault.HasApp(ctx, scope, providerID)
}

// ProviderGate reports which providers are registered and configured for the household.
func ProviderGate(ctx context.Context, scope tenant.Scope, registry *cart.Registry, vault CredentialVault) store.ProviderGate {
	reg := registryRegistered(registry)
	configured := func(id string) bool {
		ok, err := ProviderConfigured(ctx, scope, id, vault)
		return err == nil && ok
	}
	sole := func() (string, bool) {
		if registry == nil {
			return "", false
		}
		var found string
		count := 0
		for _, id := range registry.List() {
			sid := string(id)
			if !reg(sid) || !configured(sid) {
				continue
			}
			found = sid
			count++
		}
		if count == 1 {
			return found, true
		}
		return "", false
	}
	return store.ProviderGate{Registered: reg, Configured: configured, SoleConfigured: sole}
}

// SoleConfiguredProvider names the one configured provider, when exactly one is.
func SoleConfiguredProvider(ctx context.Context, scope tenant.Scope, registry *cart.Registry, vault CredentialVault) (string, bool) {
	gate := ProviderGate(ctx, scope, registry, vault)
	if gate.SoleConfigured == nil {
		return "", false
	}
	return gate.SoleConfigured()
}

// LineCanSendToCart says whether a list line can go to the provider's online cart.
func LineCanSendToCart(lineCtx *store.LineStoreContext, row shopping.ShoppingListItem, productID, providerID string, scope map[string]struct{}, gate store.ProviderGate) bool {
	if scope != nil {
		if _, ok := scope[row.ItemID]; !ok {
			return false
		}
	}
	if lineCtx.TaggedOnlyElsewhere(productID, providerID) {
		return false
	}
	storeID := ""
	if lineCtx != nil {
		storeID = lineCtx.LineStore(row.RunStoreID, productID)
	}
	return store.CanSendToCart(lineCtx, storeID, providerID, gate)
}

// LoadLineStoreContext reads the store assignments lines are resolved against.
func LoadLineStoreContext(ctx context.Context, db *sql.DB, scope tenant.Scope) (*store.LineStoreContext, error) {
	if db == nil {
		return &store.LineStoreContext{}, nil
	}
	return store.LoadLineStoreContext(ctx, db, scope)
}
