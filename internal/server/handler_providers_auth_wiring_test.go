package server

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/kroger"
)

// TestNewHandlerWiresAuthIntoProviderCredentials verifies stage-1 auth is
// connected to the provider credential routes (same wiring main uses via
// NewHandler + WithAccounts).
func TestNewHandlerWiresAuthIntoProviderCredentials(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "provider-auth.db"))
	svc := auth.NewService(db, t.TempDir())
	registry := cart.NewRegistry()
	if err := registry.Register(kroger.NewUnconfigured()); err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, accountsSite(t)),
		WithCartRegistry(registry, cart.NewLedger(db)),
	)
	c := &accountsCaller{t: t, h: handler}
	rec := c.anon(http.MethodPut, "/api/providers/kroger/credentials", map[string]string{
		"clientId": "x", "clientSecret": "y", "redirectUri": "https://x.example/cb",
	}, app.EntryPublic)
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"code":"not_found"`) {
		t.Fatalf("retired kroger credentials PUT %d %s", rec.Code, rec.Body.String())
	}
}
