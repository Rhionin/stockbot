package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/clientmsg"
)

func TestServerErrorDropsClientDetails(t *testing.T) {
	onHand := 2
	available := true
	unit := "oz"
	detailed := func(status int) error {
		return &HTTPError{
			Code: status, Message: "That name is taken.", ErrorCode: "invalid",
			Field: "name", Provider: "Kroger", Members: []string{"a"}, Suggestions: []string{"b"},
			ItemID: "item-1", OnHand: &onHand, CheckReason: "no_token", Blockers: []string{"c"},
			AmountAvailable: &available, AmountUnit: &unit,
		}
	}

	client := httptest.NewRecorder()
	writeStatusError(httptest.NewRequest(http.MethodPost, "/api/groups", nil), client, http.StatusUnprocessableEntity, detailed(http.StatusUnprocessableEntity))
	for _, part := range []string{`"field":"name"`, `"checkReason":"no_token"`, `"blockers":["c"]`, `"amountUnit":"oz"`, `"onHand":2`} {
		if !strings.Contains(client.Body.String(), part) {
			t.Fatalf("4xx body lost %s: %s", part, client.Body.String())
		}
	}

	server := httptest.NewRecorder()
	writeStatusError(httptest.NewRequest(http.MethodPost, "/api/groups", nil), server, http.StatusInternalServerError, detailed(http.StatusInternalServerError))
	if got, want := server.Body.String(), `{"error":"`+clientmsg.Generic+`","code":"internal"}`; got != want {
		t.Fatalf("5xx body = %s, want %s", got, want)
	}
}

func TestProviderUnavailableKeepsOnlySentenceAndProvider(t *testing.T) {
	err := ProviderUnavailable("Kroger").(*HTTPError)
	err.Field = "store"
	err.CheckReason = "no_token"
	rec := httptest.NewRecorder()
	writeStatusError(httptest.NewRequest(http.MethodPost, "/api/shopping-list/send", nil), rec, http.StatusBadGateway, err)
	want := `{"error":"Kroger isn't responding. Try again later.","code":"provider_unavailable","provider":"Kroger"}`
	if rec.Body.String() != want {
		t.Fatalf("body = %s, want %s", rec.Body.String(), want)
	}
}

func TestClientErrorNeverSendsRawErrorText(t *testing.T) {
	cases := []struct {
		name   string
		status int
		err    error
		want   string
	}{
		{"plain error", http.StatusConflict, errors.New("UNIQUE constraint failed: groups.name"),
			`{"error":"` + auth.SentenceConflict + `","code":"conflict"}`},
		{"wrapped cause without a sentence", http.StatusBadRequest, &HTTPError{Code: http.StatusBadRequest, Err: errors.New("strconv.Atoi: parsing \"x\"")},
			`{"error":"` + auth.SentenceValidation + `","code":"validation"}`},
		{"forbidden", http.StatusForbidden, errors.New("role check failed for user-1"),
			`{"error":"` + sentenceForbidden + `"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			writeStatusError(httptest.NewRequest(http.MethodPost, "/api/groups", nil), rec, tc.status, tc.err)
			if rec.Code != tc.status || rec.Body.String() != tc.want {
				t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), tc.status, tc.want)
			}
		})
	}

	named := httptest.NewRecorder()
	writeStatusError(httptest.NewRequest(http.MethodPost, "/api/groups", nil), named, http.StatusConflict, fmt.Errorf("saving: %w", Conflict("That group already exists.")))
	if want := `{"error":"That group already exists.","code":"conflict"}`; named.Body.String() != want {
		t.Fatalf("named sentence = %s, want %s", named.Body.String(), want)
	}
}

func TestAuthRouteErrorBodies(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		status int
		want   string
	}{
		{"validation with field", &auth.Error{Code: auth.CodeValidation, Message: auth.SentencePasswordShort, Field: "password"},
			http.StatusBadRequest, `{"error":"` + auth.SentencePasswordShort + `","code":"validation","field":"password"}`},
		{"unauthorized", &auth.Error{Code: auth.CodeUnauthorized, Message: auth.SentenceUnauthorized},
			http.StatusUnauthorized, `{"error":"` + auth.SentenceUnauthorized + `","code":"unauthorized"}`},
		{"forbidden role", &auth.Error{Code: auth.CodeForbiddenRole, Message: auth.SentenceForbidden},
			http.StatusForbidden, `{"error":"` + auth.SentenceForbidden + `","code":"forbidden_role"}`},
		{"last owner", &auth.Error{Code: auth.CodeLastOwner, Message: auth.SentenceLastOwner},
			http.StatusConflict, `{"error":"` + auth.SentenceLastOwner + `","code":"last_owner"}`},
		{"upgrade", &auth.Error{Code: auth.CodeUpgrade, Message: auth.SentenceUpgrade},
			http.StatusUpgradeRequired, `{"error":"` + auth.SentenceUpgrade + `","code":"upgrade_required"}`},
		{"too large", &auth.Error{Code: auth.CodeTooLarge, Message: auth.SentenceTooLarge},
			http.StatusRequestEntityTooLarge, `{"error":"` + auth.SentenceTooLarge + `","code":"payload_too_large"}`},
		{"unwritable setup code", &auth.Error{Code: auth.CodeUnwritable, Message: "The setup code could not be written.", Err: errors.New("permission denied")},
			http.StatusNotFound, `{"error":"The setup code could not be written.","code":"unwritable"}`},
		{"busy without a driver error", auth.AsError(auth.ErrBusy),
			http.StatusServiceUnavailable, `{"error":"` + clientmsg.Busy + `","code":"busy"}`},
		{"full disk outside the database", auth.AsError(&auth.Error{Code: auth.CodeNoSpace, Message: clientmsg.NoSpace, Err: syscall.ENOSPC}),
			http.StatusServiceUnavailable, `{"error":"` + clientmsg.NoSpace + `","code":"no_space"}`},
		{"internal", auth.AsError(errors.New("sql: no such table: users")),
			http.StatusInternalServerError, `{"error":"` + clientmsg.Generic + `","code":"internal"}`},
		{"unknown code with its own sentence", &auth.Error{Code: "surprise", Message: "raw detail"},
			http.StatusInternalServerError, `{"error":"` + clientmsg.Generic + `","code":"internal"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			writeAccounts(rec, httptest.NewRequest(http.MethodPost, "/api/auth/login", nil), tc.err)
			if rec.Code != tc.status || rec.Body.String() != tc.want {
				t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), tc.status, tc.want)
			}
		})
	}

	limited := httptest.NewRecorder()
	writeAccounts(limited, httptest.NewRequest(http.MethodPost, "/api/auth/login", nil), &auth.Error{Code: auth.CodeRateLimited, Message: auth.SentenceRate, Retry: 3 * time.Second})
	if limited.Code != http.StatusTooManyRequests || limited.Header().Get("Retry-After") != "3" {
		t.Fatalf("rate limited %d retry %q", limited.Code, limited.Header().Get("Retry-After"))
	}
	if want := `{"error":"` + auth.SentenceRate + `","code":"rate_limited"}`; limited.Body.String() != want {
		t.Fatalf("rate limited body = %s", limited.Body.String())
	}
}

func TestAuthRouteServerErrorLogsRoute(t *testing.T) {
	var slogBuf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&slogBuf, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/households/h-1/members", nil)
	req.Pattern = "POST /api/households/{id}/members"
	writeAccounts(rec, req, auth.AsError(errors.New("sql: no such table: members")))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", rec.Code)
	}
	logged := slogBuf.String()
	if !strings.Contains(logged, `msg="request failed"`) || !strings.Contains(logged, `route="POST /api/households/{id}/members"`) || !strings.Contains(logged, "method=POST") {
		t.Fatalf("log = %s", logged)
	}
}

func TestAuthRouteClientHangUpWritesNothing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil).WithContext(ctx)
	rec := httptest.NewRecorder()
	writeAccounts(rec, req, auth.AsError(fmt.Errorf("loading session: %w", context.Canceled)))
	if rec.Body.Len() != 0 {
		t.Fatalf("hung-up request got a body: %s", rec.Body.String())
	}

	live := httptest.NewRecorder()
	writeAccounts(live, httptest.NewRequest(http.MethodGet, "/api/me", nil), auth.AsError(fmt.Errorf("loading session: %w", context.Canceled)))
	if live.Code != http.StatusInternalServerError {
		t.Fatalf("live request status = %d", live.Code)
	}
}
