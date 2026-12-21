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
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
)

func TestSentryStaysOffWithoutDSN(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	settings := sentryproxy.LoadSettings(func(key string) string {
		if key == "SENTRY_TUNNEL_PROJECT_IDS" {
			return "123"
		}
		return ""
	})
	if settings.DSN != "" || settings.Rejected {
		t.Fatalf("settings = %+v", settings)
	}
	if err := sentryproxy.Init(settings); err != nil {
		t.Fatalf("init: %v", err)
	}
	if sentryproxy.Enabled() {
		t.Fatal("reporting enabled with an empty DSN")
	}
	reportServerError(nil, errors.New("stock item Oat Milk"))
	sentryproxy.Flush()
	if len(tr.snapshot()) != 0 {
		t.Fatal("empty DSN sent an event")
	}
	if tr.flush != 0 {
		t.Fatal("empty DSN flushed the transport")
	}
}

func TestCanceledRequestIsNotReported(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}
	var slogBuf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&slogBuf, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })

	canceled := true
	handler := HandleJSON(func(Request[struct{}, struct{}]) (struct{}, error) {
		if canceled {
			return struct{}{}, fmt.Errorf("select pantry row oat milk: %w", context.Canceled)
		}
		return struct{}{}, errors.New("disk full")
	})
	res := serveJSON(handler, http.MethodGet, "/api/inventory", "")
	if res.code != http.StatusInternalServerError || !strings.Contains(res.body, "Something went wrong") {
		t.Fatalf("status = %d %s", res.code, res.body)
	}
	if strings.Contains(res.body, "oat milk") || strings.Contains(strings.ToLower(res.body), "context canceled") {
		t.Fatalf("body = %s", res.body)
	}
	if events := tr.errors(); len(events) != 0 {
		t.Fatalf("canceled request was reported: %+v", events)
	}
	logged := slogBuf.String()
	if !strings.Contains(logged, "level=INFO") || !strings.Contains(logged, "request canceled") {
		t.Fatalf("log = %q", logged)
	}
	if strings.Contains(strings.ToLower(logged), "oat milk") || strings.Contains(logged, "level=ERROR") {
		t.Fatalf("log = %q", logged)
	}

	canceled = false
	slogBuf.Reset()
	res = serveJSON(handler, http.MethodGet, "/api/inventory", "")
	if res.code != http.StatusInternalServerError {
		t.Fatalf("status = %d %s", res.code, res.body)
	}
	events := tr.errors()
	if len(events) != 1 || len(events[0].Exception) == 0 {
		t.Fatalf("events = %+v", events)
	}
}

func TestServerErrorIsReportedWithoutHouseholdText(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	settings := sentryproxy.LoadSettings(func(key string) string {
		if key == "SENTRY_DSN" {
			return fakeSentryDSN
		}
		if key == "SENTRY_ENVIRONMENT" {
			return "test"
		}
		return ""
	})
	if err := sentryproxy.Init(settings); err != nil {
		t.Fatalf("init: %v", err)
	}

	var handler http.Handler = HandleJSON(func(Request[struct{}, struct{}]) (struct{}, error) {
		return struct{}{}, fmt.Errorf("stock item Oat Milk: %w", errors.New("disk full"))
	})
	handler = sentryproxy.Middleware(handler)

	req := httptest.NewRequest(http.MethodPost, "/api/items/item-9?token=query-secret", strings.NewReader(`{"name":"Oat Milk"}`))
	req.Host = "stockbot.example"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cookie", "pantry_session=cookie-secret")
	req.Header.Set("Authorization", "Bearer auth-secret")
	req.Header.Set("X-Sync-Token", "header-token")
	req.Header.Set("X-Pantry-Secret", "header-secret")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "Oat Milk") {
		t.Fatalf("response leaked the item name: %s", rec.Body.String())
	}

	events := tr.errors()
	if len(events) != 1 {
		t.Fatalf("events = %d", len(events))
	}
	assertNoHouseholdText(t, events[0])
	if events[0].Request == nil || events[0].Request.URL != "/api/items/item-9" {
		t.Fatalf("request = %+v", events[0].Request)
	}
	if len(events[0].Exception) == 0 || !strings.Contains(events[0].Exception[0].Value, "server error (") {
		t.Fatalf("exception = %+v", events[0].Exception)
	}

	bad := httptest.NewRequest(http.MethodPost, "/api/items/item-9", strings.NewReader("{"))
	badRec := httptest.NewRecorder()
	handler.ServeHTTP(badRec, bad)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("bad status = %d", badRec.Code)
	}
	if len(tr.errors()) != 1 {
		t.Fatal("a 400 was reported")
	}
}

func TestUnmatchedAndUnauthorizedTransactionNames(t *testing.T) {
	t.Cleanup(sentryproxy.UseTracesSampleRate(1))

	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /api/build", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := sentryproxy.Middleware(mux)

	miss := httptest.NewRequest(http.MethodGet, "/api/items/item-9", nil)
	missRec := httptest.NewRecorder()
	handler.ServeHTTP(missRec, miss)
	if missRec.Code != http.StatusNotFound {
		t.Fatalf("unmatched status = %d", missRec.Code)
	}

	health := httptest.NewRequest(http.MethodGet, "/health", nil)
	healthRec := httptest.NewRecorder()
	handler.ServeHTTP(healthRec, health)
	if healthRec.Code != http.StatusOK {
		t.Fatalf("health status = %d", healthRec.Code)
	}

	build := httptest.NewRequest(http.MethodGet, "/api/build", nil)
	buildRec := httptest.NewRecorder()
	handler.ServeHTTP(buildRec, build)
	if buildRec.Code != http.StatusOK {
		t.Fatalf("build status = %d", buildRec.Code)
	}

	db := setupTestDB(t)
	svc := auth.NewService(db, t.TempDir())
	site := accountsSite(t)
	authed := http.NewServeMux()
	authed.HandleFunc("POST /api/items/{id}", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	locked := sentryproxy.Middleware((&accounts{svc: svc, site: site}).Middleware(authed))
	denied := accountsRequest(http.MethodPost, "/api/items/item-9", "", nil, app.EntryPublic, "")
	deniedRec := httptest.NewRecorder()
	locked.ServeHTTP(deniedRec, denied)
	if deniedRec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d body %s", deniedRec.Code, deniedRec.Body.String())
	}

	var buildName, deniedName string
	for _, event := range tr.snapshot() {
		if event.Type != "transaction" {
			continue
		}
		if strings.Contains(event.Transaction, "item-9") {
			t.Fatalf("transaction name = %q", event.Transaction)
		}
		switch event.Transaction {
		case "GET <unmatched>":
			t.Fatalf("unmatched 404 was traced: %q", event.Transaction)
		case "GET /api/build":
			buildName = event.Transaction
		case "POST <unmatched>":
			deniedName = event.Transaction
		case "GET /health":
			t.Fatal("health was traced")
		}
	}
	if buildName == "" || deniedName == "" {
		t.Fatalf("names build=%q denied=%q", buildName, deniedName)
	}
}

func TestSentryMiddlewareScrubsErrorAndTransaction(t *testing.T) {
	t.Cleanup(sentryproxy.UseTracesSampleRate(1))

	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/items/{id}", HandleJSON(func(Request[struct{}, struct{}]) (struct{}, error) {
		return struct{}{}, fmt.Errorf("stock item Oat Milk: %w", errors.New("disk full"))
	}))
	handler := sentryproxy.Middleware(mux)

	req := httptest.NewRequest(http.MethodPost, "/api/items/item-9?token=query-secret", strings.NewReader(`{"name":"Oat Milk"}`))
	req.Host = "stockbot.example"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Stockbot/1")
	req.Header.Set("Cookie", "pantry_session=cookie-secret")
	req.Header.Set("Authorization", "Bearer auth-secret")
	req.Header.Set("X-Pantry-Client-Ip", "198.51.100.77")
	req.Header.Set("Cf-Connecting-Ip", "203.0.113.77")
	req.Header.Set("X-Pantry-Deploy-Signature", "deploy-signature-value")
	req.Header.Set("Cf-Ray", "cf-ray-value")
	req.Header.Set("Cf-Visitor", "cf-visitor-value")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}

	var errorEvent, transaction *sentry.Event
	for _, event := range tr.snapshot() {
		if event.Type == "transaction" {
			if transaction != nil {
				t.Fatal("two transactions")
			}
			transaction = event
			continue
		}
		if errorEvent != nil {
			t.Fatal("two errors")
		}
		errorEvent = event
	}
	if errorEvent == nil || transaction == nil {
		t.Fatalf("error present=%v transaction present=%v", errorEvent != nil, transaction != nil)
	}
	assertScrubbedTransportEvent(t, errorEvent)
	assertScrubbedTransportEvent(t, transaction)
	if transaction.Transaction != "POST /api/items/{id}" || strings.Contains(transaction.Transaction, "item-9") {
		t.Fatalf("transaction name = %q", transaction.Transaction)
	}
}

func assertScrubbedTransportEvent(t *testing.T, event *sentry.Event) {
	t.Helper()
	if event.Request == nil {
		t.Fatal("missing request")
	}
	if event.Request.URL != "/api/items/item-9" {
		t.Fatalf("url = %q", event.Request.URL)
	}
	if event.Request.QueryString != "" || event.Request.Data != "" || event.Request.Cookies != "" {
		t.Fatalf("request kept query, body, or cookies: %+v", event.Request)
	}
	if event.Request.Headers["Content-Type"] != "application/json" || event.Request.Headers["User-Agent"] != "Stockbot/1" || len(event.Request.Headers) != 2 {
		t.Fatalf("headers = %#v", event.Request.Headers)
	}
	for _, name := range []string{
		"Authorization", "Cookie", "Set-Cookie", "Host",
		"X-Pantry-Client-Ip", "Cf-Connecting-Ip", "X-Pantry-Deploy-Signature",
		"Cf-Ray", "Cf-Visitor",
	} {
		if _, ok := event.Request.Headers[name]; ok {
			t.Fatalf("header %s kept", name)
		}
	}
	var blob strings.Builder
	blob.WriteString(event.Message)
	blob.WriteString(event.Transaction)
	blob.WriteString(event.Request.URL)
	blob.WriteString(event.Request.QueryString)
	blob.WriteString(event.Request.Data)
	blob.WriteString(event.Request.Cookies)
	for name, value := range event.Request.Headers {
		blob.WriteString(name)
		blob.WriteString(value)
	}
	for _, ex := range event.Exception {
		blob.WriteString(ex.Value)
		blob.WriteString(ex.Type)
	}
	for key, value := range event.Tags {
		blob.WriteString(key)
		blob.WriteString(value)
	}
	for _, span := range event.Spans {
		if span == nil {
			continue
		}
		blob.WriteString(span.Name)
		blob.WriteString(span.Description)
	}
	for _, crumb := range event.Breadcrumbs {
		if crumb == nil {
			continue
		}
		blob.WriteString(crumb.Message)
		for key, value := range crumb.Data {
			blob.WriteString(key)
			if text, ok := value.(string); ok {
				blob.WriteString(text)
			}
		}
	}
	for _, secret := range []string{
		"query-secret", "cookie-secret", "auth-secret", "198.51.100.77", "203.0.113.77",
		"deploy-signature-value", "cf-ray-value", "cf-visitor-value", "stockbot.example", "Oat Milk",
	} {
		if strings.Contains(blob.String(), secret) {
			t.Fatalf("event kept %q", secret)
		}
	}
}
