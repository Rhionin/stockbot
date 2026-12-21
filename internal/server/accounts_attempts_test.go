package server

import (
	"net/http"
	"path/filepath"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

func TestSignInAttemptsCountTowardRateLimit(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "accounts-attempts.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	ensureAccountsAccount(t, svc, handler, site, setupDir)

	login := func(remote, password string) *http.Response {
		rec := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
			"email": "owner@pantry.test", "password": password,
		}, app.EntryPublic, remote)
		return rec.Result()
	}

	const noisy = "198.51.100.30:443"
	for i := range 40 {
		if res := login(noisy, "short"); res.StatusCode != http.StatusBadRequest {
			t.Fatalf("short password %d: status %d", i+1, res.StatusCode)
		}
	}
	if res := login(noisy, "wrong password here"); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("validation errors counted toward the limit: status %d", res.StatusCode)
	}

	const guesser = "198.51.100.31:443"
	for i := range 5 {
		if res := login(guesser, "wrong password here"); res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("bad password %d: status %d", i+1, res.StatusCode)
		}
	}
	res := login(guesser, "correct horse")
	if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") == "" {
		t.Fatalf("after repeated bad passwords: status %d retry %q", res.StatusCode, res.Header.Get("Retry-After"))
	}
	if cookies := res.Cookies(); len(cookies) != 0 {
		t.Fatalf("a limited sign-in set a cookie: %v", cookies)
	}
}

func TestPairingAttemptsSkipValidationErrors(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "accounts-pair-attempts.db"))
	svc := auth.NewService(db, t.TempDir())
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, accountsSite(t)))

	const remote = "198.51.100.32:443"
	pair := func(code string) int {
		return accountsDo(handler, http.MethodPost, "/api/devices/pair/complete", "", map[string]string{"code": code}, app.EntryPublic, remote).Code
	}
	for i := range 30 {
		if got := pair(" "); got != http.StatusBadRequest {
			t.Fatalf("blank code %d: status %d", i+1, got)
		}
	}
	if got := pair("SBP-0123-ABCD-0"); got == http.StatusTooManyRequests {
		t.Fatal("blank codes counted toward the pairing limit")
	}
}
