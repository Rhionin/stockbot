package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/carttest"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/cart/kroger"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func krogerTestTokenTransport() http.RoundTripper {
	return roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if strings.Contains(req.URL.Path, "/oauth2/token") {
			return provisionTestJSONResponse(http.StatusOK, `{"access_token":"throwaway","expires_in":1}`), nil
		}
		return nil, io.ErrUnexpectedEOF
	})
}

func setupKrogerAppOperator(t *testing.T, extra ...Option) (*accountsCaller, *sql.DB, string, *kroger.Adapter) {
	t.Helper()
	setupDir := t.TempDir()
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "kroger-app.db"))
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("env-client", "env-secret", site.AbsoluteURL("/api/providers/kroger/callback"), "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	adapter.WithTransport(krogerTestTokenTransport())
	if err := registry.Register(adapter, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	opts := []Option{
		WithAccounts(svc, site),
		WithCartRegistry(registry, cart.NewLedger(db)),
		WithProviderEnv(ProviderEnv{
			ClientID: "env-client", ClientSecret: "env-secret",
			RedirectURI: site.AbsoluteURL("/api/providers/kroger/callback"), Modality: "PICKUP",
		}),
	}
	opts = append(opts, extra...)
	handler, _ := setupOnDB(t, db, nil, opts...)
	caller := &accountsCaller{t: t, h: handler}
	if rec := caller.call(http.MethodGet, "/setup", nil, app.EntryPublic, nil); rec.Code != http.StatusOK {
		t.Fatalf("setup page %d", rec.Code)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	if rec := caller.call(http.MethodPost, "/setup", map[string]string{
		"setupCode": code, "name": "Ada Admin", "email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, nil); rec.Code != http.StatusOK {
		t.Fatalf("setup %d %s", rec.Code, rec.Body.String())
	}
	login := caller.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, nil)
	if login.Code != http.StatusOK {
		t.Fatalf("login %d %s", login.Code, login.Body.String())
	}
	caller.cookie = cookieFrom(t, login, site.SessionCookie().Name)
	var session auth.SessionView
	if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil || session.ActiveHouseholdID == nil {
		t.Fatalf("session %s", login.Body.String())
	}
	return caller, db, *session.ActiveHouseholdID, adapter
}

func TestKrogerAppRetiredCredentialsRoutes404(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "kroger credentials PUT and DELETE are retired",
		setup: func(env testEnv) {
			if err := env.Registry.Register(kroger.NewUnconfigured()); err != nil {
				env.T.Fatal(err)
			}
		},
		httpExchange: httpExchange{
			method: "PUT", path: "/api/providers/kroger/credentials",
			body:           `{"clientId":"x","clientSecret":"y","redirectUri":"https://example.test/cb","modality":"PICKUP"}`,
			expectedStatus: http.StatusNotFound,
			assertions:     []assertion{{path: "$.code", value: "not_found"}},
		},
		afterRequest: exchanges(httpExchange{
			method:         http.MethodDelete,
			path:           "/api/providers/kroger/credentials",
			expectedStatus: http.StatusNotFound,
			assertions:     []assertion{{path: "$.code", value: "not_found"}},
		}),
	}})
}

func TestKrogerAppDisabledContract(t *testing.T) {
	setupDir := t.TempDir()
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "kroger-disabled.db"))
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	registry := cart.NewRegistry()
	if err := registry.Register(kroger.NewUnconfigured()); err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, site),
		WithCartRegistry(registry, cart.NewLedger(db)),
		WithProviderEnv(ProviderEnv{Disabled: true}),
	)
	caller := &accountsCaller{t: t, h: handler}
	if rec := caller.call(http.MethodGet, "/setup", nil, app.EntryPublic, nil); rec.Code != http.StatusOK {
		t.Fatal(rec.Code)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	caller.call(http.MethodPost, "/setup", map[string]string{
		"setupCode": code, "name": "Op", "email": "op@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	login := caller.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": "op@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	caller.cookie = cookieFrom(t, login, site.SessionCookie().Name)
	scope, err := auth.PrimaryScope(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	house := scope.HouseholdID()
	caller.house = house
	rec := caller.authed(http.MethodGet, "/api/households/"+house+"/kroger-app", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"disabled"`) {
		t.Fatalf("GET disabled %d %s", rec.Code, rec.Body.String())
	}
	put := caller.authed(http.MethodPut, "/api/households/"+house+"/kroger-app", map[string]string{
		"clientId": "a", "clientSecret": "b", "modality": "PICKUP",
	})
	if put.Code != http.StatusConflict || !strings.Contains(put.Body.String(), `"code":"store_disabled"`) {
		t.Fatalf("PUT disabled %d %s", put.Code, put.Body.String())
	}
}

func TestKrogerAppGetForeignHouseholdWhenDisabledReturns404(t *testing.T) {
	setupDir := t.TempDir()
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "kroger-disabled-foreign.db"))
	svc := auth.NewService(db, setupDir)
	if err := svc.Ensure(t.Context()); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	setup := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Op", "email": "op@test", "password": "correct horse",
	}, app.EntryPublic, "")
	if setup.Code != http.StatusOK {
		t.Fatal(setup.Body.String())
	}
	primary, err := auth.PrimaryScope(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	var userID string
	if err := db.QueryRow(`SELECT user_id FROM memberships WHERE household_id = ?`, primary.HouseholdID()).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	birch := cedarHousehold(t, db)
	krogerApp := &KrogerAppHandler{DB: db, Auth: svc, Env: ProviderEnv{Disabled: true}}
	ctx := auth.WithPrincipal(t.Context(), auth.Principal{Kind: "account", UserID: userID})
	_, err = krogerApp.Get(Request[struct{}, krogerHouseholdParams]{
		Context: ctx, PathParams: krogerHouseholdParams{ID: birch},
	})
	var he *HTTPError
	if !errors.As(err, &he) || he.Code != http.StatusNotFound {
		t.Fatalf("foreign GET with DISABLE_KROGER want 404 from requireMember before disabled, got err=%v", err)
	}
	view, err := krogerApp.Get(Request[struct{}, krogerHouseholdParams]{
		Context: ctx, PathParams: krogerHouseholdParams{ID: primary.HouseholdID()},
	})
	if err != nil {
		t.Fatal(err)
	}
	disabled, ok := view.(KrogerAppDisabled)
	if !ok || disabled.Status != "disabled" {
		t.Fatalf("member GET want KrogerAppDisabled, got %#v", view)
	}
}

func TestKrogerAppOwnerSaveAndForeignHousehold404(t *testing.T) {
	caller, db, primary, _ := setupKrogerAppOperator(t)
	caller.house = primary
	if rec := caller.authed(http.MethodPut, "/api/providers/kroger/credentials", map[string]string{
		"clientId": "old", "clientSecret": "old", "redirectUri": "https://old.example/cb",
	}); rec.Code != http.StatusNotFound {
		t.Fatalf("retired PUT %d %s", rec.Code, rec.Body.String())
	}
	put := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "house-app", "clientSecret": "house-secret", "modality": "PICKUP",
	})
	if put.Code != http.StatusOK || !strings.Contains(put.Body.String(), `"configured":true`) {
		t.Fatalf("owner PUT %d %s", put.Code, put.Body.String())
	}
	get := caller.authed(http.MethodGet, "/api/households/"+primary+"/kroger-app", nil)
	if get.Code != http.StatusOK || !strings.Contains(get.Body.String(), `"configured":true`) {
		t.Fatalf("GET after save %d %s", get.Code, get.Body.String())
	}
	testPost := caller.authed(http.MethodPost, "/api/households/"+primary+"/kroger-app/test", nil)
	if testPost.Code != http.StatusOK || !strings.Contains(testPost.Body.String(), `"ok":true`) {
		t.Fatalf("POST test saved creds %d %s", testPost.Code, testPost.Body.String())
	}
	if _, err := db.Exec(`
		INSERT INTO provider_connections (id, user_id, household_id, provider_id, state, app_key, updated_at)
		VALUES ('conn-test', 'user-1', ?, 'kroger', 'connected', 'stale', '2026-01-01T00:00:00Z')`, primary); err != nil {
		t.Fatal(err)
	}
	change := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "new-app", "clientSecret": "new-secret", "modality": "DELIVERY",
	})
	if change.Code != http.StatusOK {
		t.Fatalf("change client PUT %d %s", change.Code, change.Body.String())
	}
	var state string
	if err := db.QueryRow(`SELECT state FROM provider_connections WHERE household_id = ? AND provider_id = 'kroger'`, primary).Scan(&state); err != nil {
		t.Fatal(err)
	}
	if state != "reauth_required" {
		t.Fatalf("connection state = %q", state)
	}
	del := caller.authed(http.MethodDelete, "/api/households/"+primary+"/kroger-app", nil)
	if del.Code != http.StatusOK || strings.Contains(del.Body.String(), `"configured":true`) {
		t.Fatalf("DELETE %d %s", del.Code, del.Body.String())
	}
	birch := "01909999-9999-7000-8000-0000000000b1"
	if _, err := db.Exec(`INSERT INTO households (id, name, restock_mode, created_at, channel_key, is_primary)
		VALUES (?, 'Birch', '', '2026-01-01T00:00:00Z', 'abcdef0123456789abcdef0123456789', 0)`, birch); err != nil {
		t.Fatal(err)
	}
	foreign := caller.authed(http.MethodGet, "/api/households/"+birch+"/kroger-app", nil)
	if foreign.Code != http.StatusNotFound {
		t.Fatalf("foreign GET %d %s", foreign.Code, foreign.Body.String())
	}
}

func TestKrogerAppCutoverRunsAtStartup(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "cutover-start.db"))
	if err := app.RunKrogerAppCutover(t.Context(), db, app.KrogerCutoverEnv{
		ClientID: "cut-client", ClientSecret: "cut-secret", RedirectURI: "https://cut.example/cb",
	}); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM app_settings WHERE key = 'kroger_app_cutover_v1' AND value = '1'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("flag count=%d err=%v", n, err)
	}
}

func TestKrogerAppPutModalityOnly(t *testing.T) {
	caller, _, primary, _ := setupKrogerAppOperator(t)
	caller.house = primary
	save := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "house-app", "clientSecret": "house-secret", "modality": "PICKUP",
	})
	if save.Code != http.StatusOK {
		t.Fatalf("initial save %d", save.Code)
	}
	mod := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"modality": "DELIVERY",
	})
	if mod.Code != http.StatusOK || !strings.Contains(mod.Body.String(), `"modality":"DELIVERY"`) {
		t.Fatalf("modality-only %d %s", mod.Code, mod.Body.String())
	}
}

func TestKrogerAppPutRejectsBadKeys(t *testing.T) {
	caller, _, primary, adapter := setupKrogerAppOperator(t)
	caller.house = primary
	adapter.WithTransport(roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if strings.Contains(req.URL.Path, "/oauth2/token") {
			return jsonResp(http.StatusUnauthorized, `{"error":"invalid_client"}`), nil
		}
		return nil, io.ErrUnexpectedEOF
	}))
	put := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "bad", "clientSecret": "bad", "modality": "PICKUP",
	})
	if put.Code != http.StatusBadRequest || !strings.Contains(put.Body.String(), `"code":"store_app_keys_rejected"`) {
		t.Fatalf("PUT bad keys %d %s", put.Code, put.Body.String())
	}
}

func jsonResp(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Body:       io.NopCloser(strings.NewReader(body)),
		Header:     http.Header{"Content-Type": []string{"application/json"}},
	}
}

func TestKrogerAppMemberForbiddenBeforeStoreDisabled(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "kroger-member-disabled.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	registry := cart.NewRegistry()
	if err := registry.Register(kroger.NewUnconfigured()); err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, site),
		WithCartRegistry(registry, cart.NewLedger(db)),
		WithProviderEnv(ProviderEnv{Disabled: true}),
	)
	owner := &accountsCaller{t: t, h: handler}
	if rec := owner.call(http.MethodGet, "/setup", nil, app.EntryPublic, nil); rec.Code != http.StatusOK {
		t.Fatal(rec.Code)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	owner.call(http.MethodPost, "/setup", map[string]string{
		"setupCode": code, "name": "Owner", "email": "owner-dis@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	login := owner.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": "owner-dis@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	owner.cookie = cookieFrom(t, login, site.SessionCookie().Name)
	var session auth.SessionView
	if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil || session.ActiveHouseholdID == nil {
		t.Fatal(login.Body.String())
	}
	invite := owner.authed(http.MethodPost, "/api/invites", map[string]string{"role": "member"})
	var created auth.InviteCreated
	if err := json.Unmarshal(invite.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	member := &accountsCaller{t: t, h: handler}
	accept := member.call(http.MethodPost, "/api/invites/accept", map[string]any{
		"code":    created.Code,
		"account": map[string]string{"name": "Mem", "email": "mem-dis@test", "password": "correct horse"},
	}, app.EntryPublic, nil)
	if accept.Code != http.StatusOK {
		t.Fatal(accept.Body.String())
	}
	mLogin := member.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": "mem-dis@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	member.cookie = cookieFrom(t, mLogin, site.SessionCookie().Name)
	member.house = *session.ActiveHouseholdID
	house := *session.ActiveHouseholdID
	path := "/api/households/" + house + "/kroger-app"
	put := member.authed(http.MethodPut, path, map[string]string{"clientId": "x", "clientSecret": "y"})
	if put.Code != http.StatusForbidden || !strings.Contains(put.Body.String(), `"code":"forbidden_role"`) {
		t.Fatalf("member PUT %d %s", put.Code, put.Body.String())
	}
	del := member.authed(http.MethodDelete, path, nil)
	if del.Code != http.StatusForbidden || !strings.Contains(del.Body.String(), `"code":"forbidden_role"`) {
		t.Fatalf("member DELETE %d %s", del.Code, del.Body.String())
	}
	post := member.authed(http.MethodPost, path+"/test", nil)
	if post.Code != http.StatusForbidden || !strings.Contains(post.Body.String(), `"code":"forbidden_role"`) {
		t.Fatalf("member POST test disabled %d %s", post.Code, post.Body.String())
	}
}

func TestKrogerAppMemberCannotDeleteOrTestWhenEnabled(t *testing.T) {
	caller, _, primary, _ := setupKrogerAppOperator(t)
	setupMemberOnHousehold(t, caller, primary, func(member *accountsCaller) {
		path := "/api/households/" + primary + "/kroger-app"
		del := member.authed(http.MethodDelete, path, nil)
		if del.Code != http.StatusForbidden || !strings.Contains(del.Body.String(), `"code":"forbidden_role"`) {
			t.Fatalf("DELETE %d %s", del.Code, del.Body.String())
		}
		post := member.authed(http.MethodPost, path+"/test", nil)
		if post.Code != http.StatusForbidden || !strings.Contains(post.Body.String(), `"code":"forbidden_role"`) {
			t.Fatalf("POST test %d %s", post.Code, post.Body.String())
		}
	})
}

func TestListProvidersKrogerDisabledShape(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "kroger disabled lists only id displayName status",
		options: []Option{
			WithProviderEnv(ProviderEnv{Disabled: true}),
		},
		setup: func(env testEnv) {
			if err := env.Registry.Register(kroger.NewUnconfigured()); err != nil {
				env.T.Fatal(err)
			}
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/providers",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			raw, _ := io.ReadAll(env.Res.Body)
			var list []map[string]json.RawMessage
			if err := json.Unmarshal(raw, &list); err != nil {
				env.T.Fatal(err)
			}
			if len(list) != 1 {
				env.T.Fatalf("len=%d body=%s", len(list), raw)
			}
			entry := list[0]
			if len(entry) != 3 {
				env.T.Fatalf("keys=%d want 3: %s", len(entry), raw)
			}
			for _, key := range []string{"id", "displayName", "status"} {
				if _, ok := entry[key]; !ok {
					env.T.Fatalf("missing %q in %s", key, raw)
				}
			}
			if string(entry["status"]) != `"disabled"` {
				env.T.Fatalf("status=%s", entry["status"])
			}
		},
	}})
}

func TestKrogerAppPutTestAppKeysStatusTableDoesNotSave(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
	}{
		{"429", http.StatusTooManyRequests, `{}`},
		{"400", http.StatusBadRequest, `{"error":"invalid_request"}`},
		{"404", http.StatusNotFound, `{}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			caller, db, primary, adapter := setupKrogerAppOperator(t)
			caller.house = primary
			adapter.WithTransport(roundTripFunc(func(req *http.Request) (*http.Response, error) {
				if strings.Contains(req.URL.Path, "/oauth2/token") {
					return jsonResp(tc.status, tc.body), nil
				}
				return nil, io.ErrUnexpectedEOF
			}))
			put := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
				"clientId": "new-app", "clientSecret": "new-secret", "modality": "PICKUP",
			})
			if put.Code != http.StatusBadRequest || !strings.Contains(put.Body.String(), `"code":"store_app_keys_rejected"`) {
				t.Fatalf("PUT %d %s", put.Code, put.Body.String())
			}
			var n int
			if err := db.QueryRow(`SELECT COUNT(*) FROM provider_app_credentials WHERE household_id = ? AND provider_id = 'kroger'`, primary).Scan(&n); err != nil || n != 0 {
				t.Fatalf("saved rows=%d err=%v", n, err)
			}
		})
	}
}

func TestKrogerAppSaveAppReplaceRollsBackOnFailure(t *testing.T) {
	saveHookCalls := 0
	caller, db, primary, _ := setupKrogerAppOperator(t, withKrogerAppAfterSaveTestHook(func() error {
		saveHookCalls++
		if saveHookCalls > 1 {
			return errors.New("injected post-save failure")
		}
		return nil
	}))
	caller.house = primary
	savePath := "/api/households/" + primary + "/kroger-app"
	saveBody := map[string]string{
		"clientId": "first-app", "clientSecret": "first-secret", "modality": "PICKUP",
	}
	save := serveAuthedWithContext(caller, 2*time.Second, http.MethodPut, savePath, saveBody)
	if save.Code != http.StatusOK {
		t.Fatalf("initial save %d %s", save.Code, save.Body.String())
	}
	when := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := db.Exec(`
		INSERT INTO provider_connections (id, user_id, household_id, provider_id, state, updated_at)
		VALUES ('conn-replace', 'user-1', ?, 'kroger', 'connected', ?)`, primary, when); err != nil {
		t.Fatal(err)
	}
	replaceBody := map[string]string{
		"clientId": "second-app", "clientSecret": "second-secret", "modality": "PICKUP",
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	type replaceResult struct {
		rec *httptest.ResponseRecorder
	}
	resultCh := make(chan replaceResult, 1)
	replaceDone := make(chan struct{})
	t.Cleanup(func() {
		// If the test body already received from resultCh, the goroutine has exited
		// and this returns immediately. On Fatalf before receive, bound the wait so
		// we do not sit until the old 3s cleanup or leave work hanging for the package
		// timeout when a DB tx is stuck.
		select {
		case <-replaceDone:
		case <-time.After(400 * time.Millisecond):
		}
	})
	go func() {
		defer close(replaceDone)
		rec := serveAuthedWithContext(caller, 2*time.Second, http.MethodPut, savePath, replaceBody)
		resultCh <- replaceResult{rec: rec}
	}()
	var replace *httptest.ResponseRecorder
	select {
	case res := <-resultCh:
		replace = res.rec
	case <-ctx.Done():
		t.Fatalf("replace hung past deadline: %v", ctx.Err())
	}
	if replace.Code != http.StatusInternalServerError {
		t.Fatalf("replace %d %s", replace.Code, replace.Body.String())
	}
	if saveHookCalls != 2 {
		t.Fatalf("save hook calls = %d, want 2 (initial save + failed replace)", saveHookCalls)
	}

	// Handler uses a request-scoped timeout; the goroutine must finish promptly after
	// sending the response so successful tests do not sit in a long t.Cleanup sleep.
	select {
	case <-replaceDone:
	case <-time.After(200 * time.Millisecond):
		t.Fatal("replace handler goroutine still running 200ms after response (possible leak)")
	}

	verifyCtx, cancelVerify := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancelVerify()
	var clientID string
	if err := db.QueryRowContext(verifyCtx, `SELECT client_id FROM provider_app_credentials WHERE household_id = ? AND provider_id = 'kroger'`, primary).Scan(&clientID); err != nil || clientID != "first-app" {
		t.Fatalf("client_id=%q err=%v", clientID, err)
	}
	verifyCtx2, cancelVerify2 := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancelVerify2()
	var state string
	if err := db.QueryRowContext(verifyCtx2, `SELECT state FROM provider_connections WHERE id = 'conn-replace'`).Scan(&state); err != nil || state != "connected" {
		t.Fatalf("state=%q err=%v", state, err)
	}
	verifyCtx3, cancelVerify3 := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancelVerify3()
	var reauthRows int
	if err := db.QueryRowContext(verifyCtx3, `SELECT COUNT(*) FROM provider_connections WHERE household_id = ? AND provider_id = 'kroger' AND state = 'reauth_required'`, primary).Scan(&reauthRows); err != nil || reauthRows != 0 {
		t.Fatalf("reauth_required rows=%d err=%v, want rollback with no reauth", reauthRows, err)
	}
}

func TestKrogerAppTestRateLimitPerHousehold(t *testing.T) {
	caller, _, primary, _ := setupKrogerAppOperator(t)
	caller.house = primary
	save := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "rate-app", "clientSecret": "rate-secret", "modality": "PICKUP",
	})
	if save.Code != http.StatusOK {
		t.Fatal(save.Body.String())
	}
	path := "/api/households/" + primary + "/kroger-app/test"
	for i := 0; i < 9; i++ {
		rec := caller.authed(http.MethodPost, path, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("test %d: %d %s", i+2, rec.Code, rec.Body.String())
		}
	}
	blocked := caller.authed(http.MethodPost, path, nil)
	if blocked.Code != http.StatusTooManyRequests || blocked.Header().Get("Retry-After") == "" || !strings.Contains(blocked.Body.String(), `"code":"rate_limited"`) {
		t.Fatalf("11th test %d retry=%q %s", blocked.Code, blocked.Header().Get("Retry-After"), blocked.Body.String())
	}
}

func TestKrogerAppTestRateLimitRetryAfterPinned(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "kroger-rate-retry.db")
	setupDir := t.TempDir()
	db := openMigratedDB(t, dbPath)
	svc := auth.NewService(db, setupDir)
	start := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return start })
	site := accountsSite(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("env-client", "env-secret", site.AbsoluteURL("/api/providers/kroger/callback"), "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	adapter.WithTransport(krogerTestTokenTransport())
	if err := registry.Register(adapter, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, site),
		WithCartRegistry(registry, cart.NewLedger(db)),
		WithProviderEnv(ProviderEnv{
			ClientID: "env-client", ClientSecret: "env-secret",
			RedirectURI: site.AbsoluteURL("/api/providers/kroger/callback"), Modality: "PICKUP",
		}),
	)
	caller := krogerTestOwner(t, handler, setupDir, site, "rate-retry@test")
	caller.house = caller.primary
	save := caller.authed(http.MethodPut, "/api/households/"+caller.primary+"/kroger-app", map[string]string{
		"clientId": "rate-app", "clientSecret": "rate-secret", "modality": "PICKUP",
	})
	if save.Code != http.StatusOK {
		t.Fatal(save.Body.String())
	}
	path := "/api/households/" + caller.primary + "/kroger-app/test"
	for i := 0; i < 9; i++ {
		if rec := caller.authed(http.MethodPost, path, nil); rec.Code != http.StatusOK {
			t.Fatalf("test %d: %d %s", i+2, rec.Code, rec.Body.String())
		}
	}
	blocked := caller.authed(http.MethodPost, path, nil)
	if blocked.Code != http.StatusTooManyRequests {
		t.Fatalf("11th test %d %s", blocked.Code, blocked.Body.String())
	}
	if blocked.Header().Get("Retry-After") != "3600" {
		t.Fatalf("first block Retry-After = %q, want 3600", blocked.Header().Get("Retry-After"))
	}
	svc.SetClock(func() time.Time { return start.Add(59*time.Minute + 59*time.Second) })
	almost := caller.authed(http.MethodPost, path, nil)
	if almost.Code != http.StatusTooManyRequests {
		t.Fatalf("still limited at 59m59s %d %s", almost.Code, almost.Body.String())
	}
	if almost.Header().Get("Retry-After") != "1" {
		t.Fatalf("Retry-After at 59m59s = %q, want 1", almost.Header().Get("Retry-After"))
	}
}

func TestKrogerAppTestRateLimitPerHouseholdOtherHouseholdUnblocked(t *testing.T) {
	caller, db, primary, _ := setupKrogerAppOperator(t)
	caller.house = primary
	save := caller.authed(http.MethodPut, "/api/households/"+primary+"/kroger-app", map[string]string{
		"clientId": "rate-app", "clientSecret": "rate-secret", "modality": "PICKUP",
	})
	if save.Code != http.StatusOK {
		t.Fatal(save.Body.String())
	}
	path := "/api/households/" + primary + "/kroger-app/test"
	for i := 0; i < 9; i++ {
		rec := caller.authed(http.MethodPost, path, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("test %d: %d %s", i+2, rec.Code, rec.Body.String())
		}
	}
	blocked := caller.authed(http.MethodPost, path, nil)
	if blocked.Code != http.StatusTooManyRequests {
		t.Fatalf("11th test %d %s", blocked.Code, blocked.Body.String())
	}
	birch := seedSecondHousehold(t, db, caller, "01909999-9999-7000-8000-0000000000c3")
	caller2 := &accountsCaller{t: t, h: caller.h, cookie: caller.cookie, house: birch}
	saveBirch := caller2.authed(http.MethodPut, "/api/households/"+birch+"/kroger-app", map[string]string{
		"clientId": "birch-app", "clientSecret": "birch-secret", "modality": "PICKUP",
	})
	if saveBirch.Code != http.StatusOK {
		t.Fatalf("birch save %d %s", saveBirch.Code, saveBirch.Body.String())
	}
	if rec := caller2.authed(http.MethodPost, "/api/households/"+birch+"/kroger-app/test", nil); rec.Code != http.StatusOK {
		t.Fatalf("other household test %d %s", rec.Code, rec.Body.String())
	}
}

func TestKrogerAppTestRateLimitWindowResets(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "kroger-rate-reset.db")
	setupDir := t.TempDir()
	db := openMigratedDB(t, dbPath)
	svc := auth.NewService(db, setupDir)
	start := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return start })
	site := accountsSite(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("env-client", "env-secret", site.AbsoluteURL("/api/providers/kroger/callback"), "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	adapter.WithTransport(krogerTestTokenTransport())
	if err := registry.Register(adapter, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, site),
		WithCartRegistry(registry, cart.NewLedger(db)),
		WithProviderEnv(ProviderEnv{
			ClientID: "env-client", ClientSecret: "env-secret",
			RedirectURI: site.AbsoluteURL("/api/providers/kroger/callback"), Modality: "PICKUP",
		}),
	)
	caller := krogerTestOwner(t, handler, setupDir, site, "rate-reset@test")
	caller.house = caller.primary
	save := caller.authed(http.MethodPut, "/api/households/"+caller.primary+"/kroger-app", map[string]string{
		"clientId": "rate-app", "clientSecret": "rate-secret", "modality": "PICKUP",
	})
	if save.Code != http.StatusOK {
		t.Fatal(save.Body.String())
	}
	path := "/api/households/" + caller.primary + "/kroger-app/test"
	for i := 0; i < 9; i++ {
		if rec := caller.authed(http.MethodPost, path, map[string]string{"clientId": "x", "clientSecret": "y"}); rec.Code != http.StatusOK {
			t.Fatalf("test %d: %d", i+2, rec.Code)
		}
	}
	if rec := caller.authed(http.MethodPost, path, map[string]string{"clientId": "x", "clientSecret": "y"}); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("blocked %d", rec.Code)
	}
	svc.SetClock(func() time.Time { return start.Add(time.Hour + time.Minute) })
	if rec := caller.authed(http.MethodPost, path, map[string]string{"clientId": "x", "clientSecret": "y"}); rec.Code != http.StatusOK {
		t.Fatalf("after window %d %s", rec.Code, rec.Body.String())
	}
}

func TestShoppingListExportEmptyBodyMultipleRegistryConfigured(t *testing.T) {
	_, env := setupTestWithDB(t)
	push := carttest.NewFake(cart.Capabilities{
		Auth: cart.AuthNone, Delivery: cart.DeliveryServerPush,
		Confirmation: cart.ConfirmNone, Mutation: cart.MutateAddOnly, Identity: cart.IdentityDerived,
	}, carttest.NewScript())
	handoff := carttest.NewFake(cart.Capabilities{
		Auth: cart.AuthNone, Delivery: cart.DeliveryClientHandoff,
		Confirmation: cart.ConfirmNone, Mutation: cart.MutateAddOnly, Identity: cart.IdentityDerived,
	}, carttest.NewScript())
	if err := env.Registry.Register(push, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	if err := env.Registry.Register(handoff, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	seedDefaultExportApp(t, env.DB, string(push.ID()))
	seedDefaultExportApp(t, env.DB, string(handoff.ID()))
	handler := handlerFromEnv(env)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/shopping-list/export", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	withRequestScope(t, env.DB, handler).ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `provider \"\" is not registered`) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
}

func TestShoppingListExportUnknownProviderRejected(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := postExportKroger(t, scoped, `{"provider":"not-registered"}`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `provider \"not-registered\" is not registered`) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
}

func TestShoppingListExportEmptyBodySingleHouseholdAppNoOp(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/shopping-list/export", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	scoped.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"exported":0`) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
}

func TestShoppingListExportKrogerSavedAppNotConnected(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	httpSpy := &krogerHTTPCallCounter{}
	adapter.WithTransport(httpSpy)
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	prov := &countingProvisioner{}
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
		Provisioner:  prov,
		Connections:  connection.NewDirectory(env.DB),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := postExportKroger(t, scoped, `{"provider":"kroger"}`)
	const wantMsg = "Couldn't connect to your Kroger account. Nothing was sent."
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"code":"reconnect_required"`) ||
		!strings.Contains(rec.Body.String(), wantMsg) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
	if prov.calls != 0 || httpSpy.calls != 0 {
		t.Fatalf("Provision=%d HTTP=%d", prov.calls, httpSpy.calls)
	}
}

func TestKrogerCallbackRejectsMismatchedAuthAppKey(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{{
		name: "callback fails when saved app no longer matches auth_app_key",
		setup: func(env testEnv) {
			adapter, err := kroger.New("my-client", "secret", "https://app.example/cb", "PICKUP")
			if err != nil {
				env.T.Fatal(err)
			}
			adapter.WithTransport(krogerTestTokenTransport())
			if err := env.Registry.Register(adapter, cart.WithCredentialsConfigured(true)); err != nil {
				env.T.Fatal(err)
			}
			seedKrogerHouseholdApp(env.T, env.DB, "my-client", "secret", "https://app.example/cb")
		},
		httpExchange: httpExchange{
			method:         http.MethodGet,
			path:           "/api/providers/kroger/authorize",
			expectedStatus: http.StatusOK,
		},
		afterRequest: func(env testEnv) {
			var body struct {
				AuthorizationURL string `json:"authorizationUrl"`
			}
			raw, _ := io.ReadAll(env.Res.Body)
			if err := json.Unmarshal(raw, &body); err != nil {
				env.T.Fatal(err)
			}
			scope := primaryScope(env.T, env.DB)
			if _, err := env.DB.Exec(`
				UPDATE provider_app_credentials SET client_id = 'replaced-client' WHERE household_id = ? AND provider_id = 'kroger'`,
				scope.HouseholdID()); err != nil {
				env.T.Fatal(err)
			}
			parsed, err := url.Parse(body.AuthorizationURL)
			if err != nil {
				env.T.Fatal(err)
			}
			state := parsed.Query().Get("state")
			executeExchange(env.T, handlerFromEnv(env), httpExchange{
				method:         http.MethodGet,
				path:           "/api/providers/kroger/callback",
				query:          map[string]string{"code": "abc", "state": state},
				expectedStatus: http.StatusSeeOther,
				bodyContains:   []string{"kroger=failed"},
			})
			var n int
			if err := env.DB.QueryRow(`SELECT COUNT(*) FROM provider_connections WHERE household_id = ? AND provider_id = 'kroger' AND state = 'connected'`, scope.HouseholdID()).Scan(&n); err != nil || n != 0 {
				env.T.Fatalf("connected rows=%d err=%v", n, err)
			}
		},
	}})
}

type countingProvisioner struct {
	calls int
}

func (c *countingProvisioner) Provision(context.Context, tenant.Scope, cart.ProviderID) (cart.ProvisionReport, error) {
	c.calls++
	return cart.ProvisionReport{}, nil
}

type krogerHTTPCallCounter struct {
	calls int
}

func (k *krogerHTTPCallCounter) RoundTrip(req *http.Request) (*http.Response, error) {
	k.calls++
	return provisionTestJSONResponse(http.StatusOK, `{"access_token":"x","expires_in":3600}`), nil
}

func postExportKroger(t *testing.T, scoped http.Handler, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/shopping-list/export", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	scoped.ServeHTTP(rec, req)
	return rec
}

func TestShoppingListExportKrogerHouseholdAppProvisionsOnce(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	httpSpy := &krogerHTTPCallCounter{}
	adapter.WithTransport(httpSpy)
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	scope := primaryScope(t, env.DB)
	when := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := env.DB.Exec(`
		INSERT INTO provider_connections (id, user_id, household_id, provider_id, state, updated_at)
		VALUES ('conn-export', 'user-1', ?, 'kroger', 'connected', ?)`, scope.HouseholdID(), when); err != nil {
		t.Fatal(err)
	}
	prov := &countingProvisioner{}
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
		Provisioner:  prov,
		Connections:  connection.NewDirectory(env.DB),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := postExportKroger(t, scoped, `{"provider":"kroger"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
	if prov.calls != 1 {
		t.Fatalf("Provision calls=%d want 1", prov.calls)
	}
	if httpSpy.calls != 0 {
		t.Fatalf("kroger HTTP calls=%d want 0", httpSpy.calls)
	}
}

func TestShoppingListExportKrogerEnvOnlyNotConfigured(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("env-client", "env-secret", "https://env.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	httpSpy := &krogerHTTPCallCounter{}
	adapter.WithTransport(httpSpy)
	if err := registry.Register(adapter, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	prov := &countingProvisioner{}
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
		Provisioner:  prov,
		Env: ProviderEnv{
			ClientID: "env-client", ClientSecret: "env-secret", RedirectURI: "https://env.example/cb", Modality: "PICKUP",
		},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := postExportKroger(t, scoped, `{"provider":"kroger"}`)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "not configured") {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
	if prov.calls != 0 {
		t.Fatalf("Provision calls=%d want 0", prov.calls)
	}
	if httpSpy.calls != 0 {
		t.Fatalf("kroger HTTP calls=%d want 0", httpSpy.calls)
	}
}

func TestShoppingListExportVaultErrorWhenAppSaved(t *testing.T) {
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	scope := primaryScope(t, env.DB)
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
	}
	if err := env.DB.Close(); err != nil {
		t.Fatal(err)
	}
	ctx := tenant.WithScope(context.Background(), scope)
	_, err = handler.Handle(Request[shoppingListExportRequest, struct{}]{
		Context: ctx,
		Body:    shoppingListExportRequest{Provider: "kroger"},
	})
	var he *HTTPError
	if !errors.As(err, &he) || he.Code != http.StatusInternalServerError {
		t.Fatalf("Handle err=%v", err)
	}
}

func TestShoppingListExportKrogerDisabledWithSavedApp(t *testing.T) {
	t.Run("handlerEnvField", func(t *testing.T) {
		testShoppingListExportKrogerDisabledWithSavedAppManualHandler(t)
	})
	t.Run("newHandlerProviderEnvWiring", func(t *testing.T) {
		testShoppingListExportKrogerDisabledViaNewHandler(t)
	})
}

func testShoppingListExportKrogerDisabledWithSavedAppManualHandler(t *testing.T) {
	t.Helper()
	_, env := setupTestWithDB(t)
	registry := cart.NewRegistry()
	adapter, err := kroger.New("house-client", "house-secret", "https://app.example/cb", "PICKUP")
	if err != nil {
		t.Fatal(err)
	}
	httpSpy := &krogerHTTPCallCounter{}
	adapter.WithTransport(httpSpy)
	if err := registry.Register(adapter); err != nil {
		t.Fatal(err)
	}
	seedKrogerHouseholdApp(t, env.DB, "house-client", "house-secret", "https://app.example/cb")
	prov := &countingProvisioner{}
	handler := &ShoppingListExportHandler{
		ShoppingList: shopping.NewStore(env.DB),
		Pantry:       inventory.NewPantry(env.DB),
		Registry:     registry,
		Credentials:  appcred.NewVault(env.DB),
		Provisioner:  prov,
		Env:          ProviderEnv{Disabled: true},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/shopping-list/export", HandleJSON(handler.Handle))
	scoped := withRequestScope(t, env.DB, mux)
	rec := postExportKroger(t, scoped, `{"provider":"kroger"}`)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"code":"store_disabled"`) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
	if prov.calls != 0 {
		t.Fatalf("Provision calls=%d want 0", prov.calls)
	}
	if httpSpy.calls != 0 {
		t.Fatalf("kroger HTTP calls=%d want 0", httpSpy.calls)
	}
}

func testShoppingListExportKrogerDisabledViaNewHandler(t *testing.T) {
	t.Helper()
	httpSpy := &krogerHTTPCallCounter{}
	caller, db, primary, adapter := setupKrogerAppOperator(t,
		WithProviderEnv(ProviderEnv{Disabled: true}),
	)
	adapter.WithTransport(httpSpy)
	caller.house = primary
	seedKrogerHouseholdApp(t, db, "house-client", "house-secret", "https://app.example/cb")
	rec := caller.authed(http.MethodPost, "/api/shopping-list/export", map[string]string{"provider": "kroger"})
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"code":"store_disabled"`) {
		t.Fatalf("export %d %s", rec.Code, rec.Body.String())
	}
	if httpSpy.calls != 0 {
		t.Fatalf("kroger HTTP calls=%d want 0", httpSpy.calls)
	}
}

func setupMemberOnHousehold(t *testing.T, owner *accountsCaller, house string, fn func(*accountsCaller)) {
	t.Helper()
	invite := owner.authed(http.MethodPost, "/api/invites", map[string]string{"role": "member"})
	var created auth.InviteCreated
	if err := json.Unmarshal(invite.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	member := &accountsCaller{t: t, h: owner.h}
	accept := member.call(http.MethodPost, "/api/invites/accept", map[string]any{
		"code":    created.Code,
		"account": map[string]string{"name": "Mem", "email": "mem-" + house + "@test", "password": "correct horse"},
	}, app.EntryPublic, nil)
	if accept.Code != http.StatusOK {
		t.Fatal(accept.Body.String())
	}
	mLogin := member.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": "mem-" + house + "@test", "password": "correct horse",
	}, app.EntryPublic, nil)
	member.cookie = cookieFrom(t, mLogin, accountsSite(t).SessionCookie().Name)
	member.house = house
	fn(member)
}

func seedSecondHousehold(t *testing.T, db *sql.DB, caller *accountsCaller, id string) string {
	t.Helper()
	when := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := db.Exec(`INSERT INTO households (id, name, restock_mode, created_at, channel_key, is_primary)
		VALUES (?, 'Second', '', '2026-01-01T00:00:00Z', 'abcdef0123456789abcdef0123456789', 0)`, id); err != nil {
		t.Fatal(err)
	}
	var userID string
	if err := db.QueryRow(`SELECT id FROM users LIMIT 1`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO memberships (household_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)`, id, userID, when); err != nil {
		t.Fatal(err)
	}
	return id
}

type krogerTestOwnerCaller struct {
	*accountsCaller
	primary string
}

func krogerTestOwner(t *testing.T, handler http.Handler, setupDir string, site app.RuntimeConfig, email string) *krogerTestOwnerCaller {
	t.Helper()
	caller := &accountsCaller{t: t, h: handler}
	if rec := caller.call(http.MethodGet, "/setup", nil, app.EntryPublic, nil); rec.Code != http.StatusOK {
		t.Fatal(rec.Code)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	caller.call(http.MethodPost, "/setup", map[string]string{
		"setupCode": code, "name": "Op", "email": email, "password": "correct horse",
	}, app.EntryPublic, nil)
	login := caller.call(http.MethodPost, "/api/auth/login", map[string]string{
		"email": email, "password": "correct horse",
	}, app.EntryPublic, nil)
	caller.cookie = cookieFrom(t, login, site.SessionCookie().Name)
	var session auth.SessionView
	if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil || session.ActiveHouseholdID == nil {
		t.Fatal(login.Body.String())
	}
	caller.house = *session.ActiveHouseholdID
	return &krogerTestOwnerCaller{accountsCaller: caller, primary: *session.ActiveHouseholdID}
}

func serveAuthedWithContext(c *accountsCaller, timeout time.Duration, method, path string, body any) *httptest.ResponseRecorder {
	req := accountsRequest(method, path, c.cookie, body, app.EntryPublic, "")
	if c.house != "" && req.Header.Get("X-Household-Id") == "" && strings.Contains(path, "/api/") {
		req.Header.Set("X-Household-Id", c.house)
	}
	ctx, cancel := context.WithTimeout(req.Context(), timeout)
	defer cancel()
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, req)
	return rec
}
