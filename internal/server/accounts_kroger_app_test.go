package server

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

func TestAccountsKrogerAppRoutesNilHandlerReturns404(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "accounts-kroger-nil.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	ensureAccountsAccount(t, svc, handler, site, setupDir)

	pair := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"email": "owner@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	cookie := cookieFrom(t, pair, site.SessionCookie().Name)
	house := primaryScope(t, db).HouseholdID()
	path := "/api/households/" + house + "/kroger-app"

	gate := &accounts{svc: svc, site: site, krogerApp: nil}
	mux := http.NewServeMux()
	gate.registerKrogerAppRoutes(mux)
	cases := []struct {
		method string
		serve  func(http.ResponseWriter, *http.Request)
	}{
		{http.MethodGet, mux.ServeHTTP},
		{http.MethodPut, mux.ServeHTTP},
		{http.MethodDelete, mux.ServeHTTP},
		{http.MethodPost, mux.ServeHTTP},
	}
	for _, tc := range cases {
		t.Run(tc.method, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := accountsRequest(tc.method, path, cookie, nil, app.EntryPublic, "")
			if tc.method == http.MethodPut {
				req = accountsRequest(tc.method, path, cookie, map[string]string{
					"clientId": "x", "clientSecret": "y", "redirectUri": "https://cb.example",
				}, app.EntryPublic, "")
			}
			if tc.method == http.MethodPost {
				req = accountsRequest(tc.method, path+"/test", cookie, nil, app.EntryPublic, "")
			}
			req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Kind: "account", UserID: "user-1"}))
			tc.serve(rec, req)
			if rec.Code == http.StatusUnauthorized {
				t.Fatalf("%s unauthorized %s", tc.method, rec.Body.String())
			}
			if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"code":"not_found"`) {
				t.Fatalf("%s %d %s", tc.method, rec.Code, rec.Body.String())
			}
		})
	}
}

func ensureAccountsAccount(t *testing.T, svc *auth.Service, handler http.Handler, site app.RuntimeConfig, setupDir string) {
	t.Helper()
	if err := svc.Ensure(t.Context()); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	setup := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Owner", "email": "owner@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	if setup.Code != http.StatusOK {
		t.Fatalf("setup %d %s", setup.Code, setup.Body.String())
	}
}
