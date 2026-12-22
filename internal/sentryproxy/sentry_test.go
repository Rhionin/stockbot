package sentryproxy

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/buildinfo"
	"github.com/getsentry/sentry-go"
	"github.com/go-json-experiment/json"
)

const fakeSentryDSN = "https://key@o1.ingest.example/123"

type recordTransport struct {
	mu     sync.Mutex
	events []*sentry.Event
	flush  time.Duration
}

func (t *recordTransport) Flush(timeout time.Duration) bool {
	t.mu.Lock()
	t.flush = timeout
	t.mu.Unlock()
	return true
}

func (t *recordTransport) Close() {}

func (t *recordTransport) snapshot() []*sentry.Event {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]*sentry.Event, len(t.events))
	copy(out, t.events)
	return out
}

func (t *recordTransport) errors() []*sentry.Event {
	var out []*sentry.Event
	for _, event := range t.snapshot() {
		if event.Type != "transaction" {
			out = append(out, event)
		}
	}
	return out
}

func assertNoHouseholdText(t *testing.T, event *sentry.Event) {
	t.Helper()
	var parts []string
	parts = append(parts, event.Message)
	for _, ex := range event.Exception {
		parts = append(parts, ex.Value, ex.Type)
		if ex.Mechanism != nil {
			parts = append(parts, ex.Mechanism.Description)
		}
	}
	if event.Request != nil {
		parts = append(parts, event.Request.URL, event.Request.QueryString, event.Request.Data, event.Request.Cookies)
		for name, value := range event.Request.Headers {
			parts = append(parts, name, value)
		}
	}
	for key, value := range event.Tags {
		parts = append(parts, key, value)
	}
	parts = append(parts, event.User.Email, event.User.Username, event.User.Name)
	for _, crumb := range event.Breadcrumbs {
		if crumb == nil {
			continue
		}
		parts = append(parts, crumb.Message)
		for key, value := range crumb.Data {
			parts = append(parts, key, fmt.Sprint(value))
		}
	}
	body := strings.Join(parts, "\n")
	for _, secret := range []string{"Oat Milk", "query-secret", "cookie-secret", "auth-secret", "header-token", "header-secret", "ada@example.com"} {
		if strings.Contains(body, secret) {
			t.Fatalf("event still contains %q: %s", secret, body)
		}
	}
}

func useSentryTransport(t *testing.T, tr sentry.Transport) {
	t.Helper()
	prev := sentryTestTransport
	sentryTestTransport = tr
	t.Cleanup(func() {
		sentryTestTransport = prev
		sentryEnabled.Store(false)
		_ = sentry.Init(sentry.ClientOptions{})
	})
}

func TestScrubSentryEventStripsSecretsAndItemNames(t *testing.T) {
	event := &sentry.Event{
		Message: "could not stock item Oat Milk for ada@example.com",
		Tags: map[string]string{
			"item":  "Oat Milk",
			"note":  "the good oats",
			"email": "ada@example.com",
			"route": "POST /api/inventory/item-9",
		},
		User: sentry.User{Email: "ada@example.com", Username: "Ada", Name: "Oat Milk"},
		Request: &sentry.Request{
			URL:         "https://stockbot.example/api/inventory/item-9?token=query-secret&name=Oat+Milk",
			Method:      "POST",
			QueryString: "token=query-secret&name=Oat+Milk",
			Data:        `{"name":"Oat Milk","note":"weekly"}`,
			Cookies:     "pantry_session=cookie-secret",
			Headers: map[string]string{
				"Authorization":             "Bearer auth-secret",
				"Cookie":                    "pantry_session=cookie-secret",
				"Set-Cookie":                "pantry_session=cookie-secret",
				"X-Sync-Token":              "header-token",
				"X-Pantry-Secret":           "header-secret",
				"X-Pantry-Client-Ip":        "198.51.100.77",
				"Cf-Connecting-Ip":          "203.0.113.77",
				"X-Pantry-Deploy-Signature": "deploy-signature-value",
				"Cf-Ray":                    "cf-ray-value",
				"Host":                      "stockbot.example",
				"Content-Type":              "application/json",
				"User-Agent":                "Stockbot/1",
			},
			Env: map[string]string{"REMOTE_ADDR": "203.0.113.8", "QUERY_STRING": "token=query-secret"},
		},
		Exception: []sentry.Exception{{
			Type:  "*scan.CommitError",
			Value: `update item "Oat Milk": database is locked`,
		}},
		Breadcrumbs: []*sentry.Breadcrumb{{
			Type:     "http",
			Category: "http",
			Message:  "saved Oat Milk ada@example.com",
			Data: map[string]interface{}{
				"url":         "https://stockbot.example/api/items/item-9?token=query-secret",
				"method":      "POST",
				"status_code": 500,
				"body":        "Oat Milk",
				"note":        "weekly",
			},
		}},
	}

	got := scrubSentryEvent(event)
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	body := string(raw)
	for _, secret := range []string{
		"Oat Milk", "ada@example.com", "query-secret", "cookie-secret",
		"auth-secret", "header-token", "header-secret", "weekly", "the good oats",
		"203.0.113.8", "198.51.100.77", "203.0.113.77",
		"deploy-signature-value", "cf-ray-value", "stockbot.example",
	} {
		if strings.Contains(body, secret) {
			t.Fatalf("event still contains %q: %s", secret, body)
		}
	}
	if got.Request.URL != "/api/inventory/item-9" {
		t.Fatalf("url = %q", got.Request.URL)
	}
	if got.Request.QueryString != "" || got.Request.Data != "" || got.Request.Cookies != "" {
		t.Fatalf("request kept query, body, or cookies: %+v", got.Request)
	}
	if got.Request.Headers["Content-Type"] != "application/json" || got.Request.Headers["User-Agent"] != "Stockbot/1" {
		t.Fatalf("headers = %#v", got.Request.Headers)
	}
	if len(got.Request.Headers) != 2 {
		t.Fatalf("headers = %#v", got.Request.Headers)
	}
	if got.Exception[0].Type != "*scan.CommitError" {
		t.Fatalf("type = %s", got.Exception[0].Type)
	}
	if got.Exception[0].Value != "server error (*scan.CommitError)" {
		t.Fatalf("value = %s", got.Exception[0].Value)
	}
	if got.Message != "server error (*scan.CommitError)" {
		t.Fatalf("message = %s", got.Message)
	}
	if got.Tags["route"] != "POST /api/inventory/item-9" {
		t.Fatalf("tags = %#v", got.Tags)
	}
	if _, ok := got.Tags["item"]; ok {
		t.Fatal("item tag kept")
	}
	if got.Breadcrumbs[0].Message != "" {
		t.Fatalf("breadcrumb message = %q", got.Breadcrumbs[0].Message)
	}
	if got.Breadcrumbs[0].Data["url"] != "/api/items/item-9" {
		t.Fatalf("breadcrumb url = %#v", got.Breadcrumbs[0].Data)
	}
	if _, ok := got.Breadcrumbs[0].Data["body"]; ok {
		t.Fatal("breadcrumb body kept")
	}
	if !got.User.IsEmpty() {
		t.Fatalf("user kept: %+v", got.User)
	}
}

func TestScrubSentryContextsAllowlist(t *testing.T) {
	event := &sentry.Event{
		Contexts: map[string]sentry.Context{
			"trace":     {"trace_id": "abc"},
			"os":        {"name": "linux"},
			"device":    {"family": "pi"},
			"runtime":   {"name": "go"},
			"browser":   {"name": "chrome"},
			"app":       {"app_start_time": "1"},
			"extra":     {"name": "Oat Milk", "note": "a note"},
			"response":  {"body": "a note"},
			"household": {"item": "Oat Milk"},
		},
	}
	got := scrubSentryEvent(event)
	for _, key := range []string{"trace", "os", "device", "runtime", "browser", "app"} {
		if _, ok := got.Contexts[key]; !ok {
			t.Fatalf("context %s dropped", key)
		}
	}
	for _, key := range []string{"extra", "response", "household"} {
		if _, ok := got.Contexts[key]; ok {
			t.Fatalf("context %s kept", key)
		}
	}
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	body := string(raw)
	for _, secret := range []string{"Oat Milk", "a note"} {
		if strings.Contains(body, secret) {
			t.Fatalf("event still contains %q: %s", secret, body)
		}
	}
}

func TestScrubSentryRejectsForwardedForSensitiveTagsAndSpanQueries(t *testing.T) {
	event := &sentry.Event{
		Request: &sentry.Request{
			URL: "/api/items/item-9",
			Headers: map[string]string{
				"Content-Type":    "application/json",
				"User-Agent":      "Stockbot/1",
				"X-Forwarded-For": "198.51.100.77",
			},
		},
		Tags: map[string]string{
			"route":       "POST /api/items?token=query-secret",
			"environment": "ada@example.com",
			"method":      "POST",
		},
		Spans: []*sentry.Span{{
			Name:        "db.query /api/x?token=query-secret",
			Description: "select item where id=? -- /x?token=query-secret",
			Data: map[string]interface{}{
				"name": "Oat Milk",
				"url":  "/x?q=query-secret",
			},
		}},
	}
	got := scrubSentryEvent(event)
	if _, ok := got.Request.Headers["X-Forwarded-For"]; ok {
		t.Fatalf("X-Forwarded-For kept: %#v", got.Request.Headers)
	}
	if got.Request.Headers["Content-Type"] != "application/json" || got.Request.Headers["User-Agent"] != "Stockbot/1" {
		t.Fatalf("headers = %#v", got.Request.Headers)
	}
	if _, ok := got.Tags["route"]; ok {
		t.Fatalf("route tag with a query kept: %#v", got.Tags)
	}
	if _, ok := got.Tags["environment"]; ok {
		t.Fatalf("environment tag with an email kept: %#v", got.Tags)
	}
	if got.Tags["method"] != "POST" {
		t.Fatalf("tags = %#v", got.Tags)
	}
	span := got.Spans[0]
	if strings.Contains(span.Name, "?") || strings.Contains(span.Name, "query-secret") {
		t.Fatalf("span name = %q", span.Name)
	}
	if span.Name != "db.query /api/x" {
		t.Fatalf("span name = %q", span.Name)
	}
	if strings.Contains(span.Description, "query-secret") || strings.Contains(span.Description, "/x?") {
		t.Fatalf("span description = %q", span.Description)
	}
	if _, ok := span.Data["name"]; ok {
		t.Fatalf("span name data kept: %#v", span.Data)
	}
	if span.Data["url"] != "/x" {
		t.Fatalf("span url = %#v", span.Data)
	}
}

func TestScrubSentryBreadcrumbDropsNil(t *testing.T) {
	if scrubSentryEvent(nil) != nil {
		t.Fatal("nil event")
	}
	if scrubSentryBreadcrumb(nil) != nil {
		t.Fatal("nil breadcrumb")
	}
}

func TestSentrySettingsUseBuildCommitAndProduction(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	prev := buildinfo.Commit
	buildinfo.Commit = "abc123test"
	t.Cleanup(func() { buildinfo.Commit = prev })

	settings := LoadSettings(func(key string) string {
		switch key {
		case "SENTRY_DSN":
			return fakeSentryDSN
		case "SENTRY_TUNNEL_PROJECT_IDS":
			return "123, 124"
		default:
			return ""
		}
	})
	if settings.Rejected || settings.IngestHost != "o1.ingest.example" || settings.Environment != "production" {
		t.Fatalf("settings = %+v", settings)
	}
	if _, ok := settings.ProjectIDs["123"]; !ok {
		t.Fatal("missing project 123")
	}
	if _, ok := settings.ProjectIDs["124"]; !ok {
		t.Fatal("missing project 124")
	}
	if err := Init(settings); err != nil {
		t.Fatalf("init: %v", err)
	}
	hub := sentry.CurrentHub()
	hub.CaptureException(errors.New("disk full"))
	events := tr.snapshot()
	if len(events) != 1 {
		t.Fatalf("events = %d", len(events))
	}
	if events[0].Release != "abc123test" {
		t.Fatalf("release = %q", events[0].Release)
	}
	if events[0].Environment != "production" {
		t.Fatalf("environment = %q", events[0].Environment)
	}
	Flush()
	low, high := sentryFlushTimeout-100*time.Millisecond, sentryFlushTimeout+100*time.Millisecond
	if tr.flush < low || tr.flush > high {
		t.Fatalf("flush = %s, want between %s and %s", tr.flush, low, high)
	}
}

func TestSentryRejectsUnusableDSN(t *testing.T) {
	settings := LoadSettings(func(key string) string {
		if key == "SENTRY_DSN" {
			return "not-a-dsn"
		}
		return ""
	})
	if !settings.Rejected || settings.DSN != "" {
		t.Fatalf("settings = %+v", settings)
	}
	named := LoadSettings(func(key string) string {
		if key == "SENTRY_DSN" {
			return fakeSentryDSN
		}
		if key == "SENTRY_ENVIRONMENT" {
			return "staging"
		}
		return ""
	})
	if named.Environment != "staging" || named.IngestHost != "o1.ingest.example" {
		t.Fatalf("named = %+v", named)
	}
}

func TestSentryRejectsFTPDSN(t *testing.T) {
	settings := LoadSettings(func(key string) string {
		if key == "SENTRY_DSN" {
			return "ftp://key@o1.ingest.example/123"
		}
		return ""
	})
	if !settings.Rejected || settings.DSN != "" || settings.IngestHost != "" {
		t.Fatalf("ftp DSN rejected=%v host set=%v dsn set=%v", settings.Rejected, settings.IngestHost != "", settings.DSN != "")
	}
}

func TestScrubSentryStripsQueryPrefix(t *testing.T) {
	const prefixed = "?token=query-secret"
	event := &sentry.Event{
		Transaction: prefixed,
		Request:     &sentry.Request{URL: prefixed},
		Spans: []*sentry.Span{{
			Name:        prefixed,
			Description: prefixed,
			Data:        map[string]interface{}{"url": prefixed},
		}},
		Breadcrumbs: []*sentry.Breadcrumb{{
			Data: map[string]interface{}{"url": prefixed, "method": "GET"},
		}},
	}
	got := scrubSentryEvent(event)
	if got.Transaction != "" {
		t.Fatalf("transaction = %q", got.Transaction)
	}
	if got.Request == nil || got.Request.URL != "" {
		t.Fatalf("request url = %#v", got.Request)
	}
	if got.Spans[0].Name != "" || got.Spans[0].Description != "" {
		t.Fatalf("span name = %q description = %q", got.Spans[0].Name, got.Spans[0].Description)
	}
	if url, _ := got.Spans[0].Data["url"].(string); url != "" || strings.Contains(fmt.Sprint(got.Spans[0].Data["url"]), "?") {
		t.Fatalf("span url = %#v", got.Spans[0].Data)
	}
	if got.Breadcrumbs[0].Data["url"] != "" {
		t.Fatalf("breadcrumb url = %#v", got.Breadcrumbs[0].Data)
	}
	if strings.Contains(fmt.Sprint(got.Transaction, got.Request.URL, got.Spans[0].Name, got.Spans[0].Description), "query-secret") {
		t.Fatal("query prefix kept a secret")
	}
}

func TestSentryTraceSamplerSkipsHealthAndEvents(t *testing.T) {
	cases := []struct {
		name string
		want float64
	}{
		{name: "GET /health", want: 0},
		{name: "GET /health/", want: 0},
		{name: "GET /api/events", want: 0},
		{name: "GET GET /api/events", want: 0},
		{name: "POST /api/products/item-9", want: sentryTracesSampleRate},
		{name: "", want: 0},
	}
	for _, tc := range cases {
		var ctx sentry.SamplingContext
		if tc.name != "" {
			ctx.Span = &sentry.Span{Name: tc.name}
		}
		if got := sentryTracesSampler(ctx); got != tc.want {
			t.Errorf("%q sample = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestPanicIsReportedAndRepanics(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := Init(Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}
	handler := Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("Oat Milk exploded")
	}))
	req := httptest.NewRequest(http.MethodGet, "/api/items/item-9", nil)
	rec := httptest.NewRecorder()
	defer func() {
		recovered := recover()
		if recovered == nil {
			t.Fatal("panic was swallowed")
		}
		if recovered != "Oat Milk exploded" {
			t.Fatalf("repanic = %#v", recovered)
		}
		events := tr.errors()
		if len(events) != 1 {
			t.Fatalf("events = %d", len(events))
		}
		assertNoHouseholdText(t, events[0])
		if events[0].Message != "server error (error)" {
			t.Fatalf("message = %q", events[0].Message)
		}
	}()
	handler.ServeHTTP(rec, req)
}

func TestTunnelConfigCarriesPublicKeys(t *testing.T) {
	settings := LoadSettings(func(key string) string {
		switch key {
		case "SENTRY_DSN":
			return fakeSentryDSN
		case "SENTRY_TUNNEL_PROJECT_IDS":
			return "123, 124"
		case "SENTRY_TUNNEL_PUBLIC_KEYS":
			return "browser-key, other-key"
		default:
			return ""
		}
	})
	cfg := settings.TunnelConfig()
	if cfg.IngestHost != "o1.ingest.example" {
		t.Fatalf("host = %q", cfg.IngestHost)
	}
	if _, ok := cfg.ProjectIDs["123"]; !ok {
		t.Fatalf("projects = %#v", cfg.ProjectIDs)
	}
	if _, ok := cfg.ProjectIDs["124"]; !ok {
		t.Fatalf("projects = %#v", cfg.ProjectIDs)
	}
	if _, ok := cfg.PublicKeys["browser-key"]; !ok || len(cfg.PublicKeys) != 2 {
		t.Fatalf("public keys = %#v", cfg.PublicKeys)
	}
	if _, ok := cfg.PublicKeys["other-key"]; !ok {
		t.Fatalf("public keys = %#v", cfg.PublicKeys)
	}
}

func (t *recordTransport) FlushWithContext(ctx context.Context) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if deadline, ok := ctx.Deadline(); ok {
		t.flush = time.Until(deadline)
	}
	return true
}

func (t *recordTransport) Configure(sentry.ClientOptions) {}

func (t *recordTransport) SendEvent(event *sentry.Event) {
	t.mu.Lock()
	t.events = append(t.events, event)
	t.mu.Unlock()
}

func TestReportInfoSendsOneInfoMessageWhenEnabled(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := Init(LoadSettings(func(key string) string {
		if key == "SENTRY_DSN" {
			return fakeSentryDSN
		}
		return ""
	})); err != nil {
		t.Fatal(err)
	}
	text := app.FixupReportPrefix + "kroger_app_cutover=done list_replan_032=pending(2)"
	ReportInfo(text)
	Flush()
	events := tr.snapshot()
	if len(events) != 1 || events[0].Level != sentry.LevelInfo || events[0].Message != text {
		t.Fatalf("events = %+v", events)
	}
}

func TestReportInfoSendsNothingWhenDisabled(t *testing.T) {
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := Init(Settings{}); err != nil {
		t.Fatal(err)
	}
	ReportInfo(app.FixupReportPrefix + "kroger_app_cutover=done")
	Flush()
	if events := tr.snapshot(); len(events) != 0 {
		t.Fatalf("events = %+v", events)
	}
}
