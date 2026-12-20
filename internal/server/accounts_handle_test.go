package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

func TestAccountsWrappedRoutesKeepTheirErrorContract(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "pantry.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	if err := svc.Ensure(context.Background()); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	setup := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Ada Lovelace", "email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	if setup.Code != http.StatusOK {
		t.Fatalf("setup %d %s", setup.Code, setup.Body.String())
	}
	login := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	cookie := cookieFrom(t, login, site.SessionCookie().Name)

	listed := accountsDo(handler, http.MethodGet, "/api/households", cookie, nil, app.EntryPublic, "")
	var list struct {
		Households []struct {
			ID   string `json:"householdId"`
			Name string `json:"name"`
		} `json:"households"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &list); err != nil || len(list.Households) == 0 {
		t.Fatalf("list households %d %s", listed.Code, listed.Body.String())
	}
	house := list.Households[0]

	raw := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Origin", "https://pantry.test")
		req.RemoteAddr = "192.0.2.10:443"
		req.Host = "pantry.test"
		req.AddCookie(&http.Cookie{Name: "__Host-stockbot_session", Value: cookie})
		req = req.WithContext(app.WithEntry(req.Context(), app.EntryPublic))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	type errBody struct {
		Error string `json:"error"`
		Code  string `json:"code"`
	}
	check := func(name string, rec *httptest.ResponseRecorder, status int, wantCode, wantSentence string) {
		t.Helper()
		var got errBody
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("%s: body %q: %v", name, rec.Body.String(), err)
		}
		if rec.Code != status || got.Code != wantCode || got.Error != wantSentence {
			t.Fatalf("%s: got %d %+v, want %d %s %q", name, rec.Code, got, status, wantCode, wantSentence)
		}
	}

	for _, tc := range []struct{ name, method, path, body string }{
		{"rename", http.MethodPatch, "/api/households/" + house.ID, `{"name":`},
		{"delete", http.MethodDelete, "/api/households/" + house.ID, `not json`},
		{"create household", http.MethodPost, "/api/households", `{`},
		{"settings", http.MethodPatch, "/api/household/settings", `{"restockMode":`},
		{"empty body", http.MethodPatch, "/api/households/" + house.ID, ``},
		{"oversize", http.MethodPatch, "/api/households/" + house.ID, `{"name":"` + strings.Repeat("a", maxJSONBodyBytes) + `"}`},
	} {
		check(tc.name, raw(tc.method, tc.path, tc.body), http.StatusBadRequest, auth.CodeValidation, auth.SentenceValidation)
	}
	invite := raw(http.MethodPost, "/api/invites", `{`)
	check("invite", invite, http.StatusBadRequest, auth.CodeValidation, auth.SentenceValidation)

	after := raw(http.MethodGet, "/api/households/"+house.ID, "")
	if after.Code != http.StatusOK || !strings.Contains(after.Body.String(), `"`+house.Name+`"`) {
		t.Fatalf("household changed after rejected bodies: %d %s", after.Code, after.Body.String())
	}

	check("unknown household", raw(http.MethodGet, "/api/households/0190aaaa-bbbb-7000-8000-00000000dead", ""),
		http.StatusNotFound, auth.CodeNotFound, auth.SentenceNotFound)

	signedOut := accountsDo(handler, http.MethodGet, "/api/households", "", nil, app.EntryPublic, "")
	check("signed out", signedOut, http.StatusUnauthorized, auth.CodeUnauthorized, auth.SentenceUnauthorized)
}
