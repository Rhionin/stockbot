package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/clientmsg"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/getsentry/sentry-go"
)

func TestSentryGroupSuggestionConstraint(t *testing.T) {
	transport := useUnsampledSentry(t)
	handler, env := setupTestWithDB(t)
	mustGroupProductWithItem(env, "gv", "Great Value Cut Green Beans")
	mustGroupProductWithItem(env, "kr", "Kroger Cut Green Beans")
	mustGroupProductWithItem(env, "dm", "Del Monte Cut Green Beans")
	const marker = "household marker"
	if _, err := env.DB.Exec(`CREATE TRIGGER reject_suggestions BEFORE INSERT ON group_suggestions
		BEGIN SELECT RAISE(ABORT, 'household marker'); END`); err != nil {
		t.Fatal(err)
	}
	const route = "/api/group-suggestions"
	executeExchange(t, handler, httpExchange{
		method: http.MethodGet, path: route, expectedStatus: http.StatusInternalServerError,
		assertions:   []assertion{{path: "$.error", value: clientmsg.Generic}, {path: "$.code", value: "internal"}},
		bodyExcludes: []string{marker},
	})
	event := assertOnlySentryFailure(t, transport, "GET "+route, "sqlite_constraint", "group.suggestions.seed", marker)
	steps := assertSentrySteps(t, event, "group.suggestions.begin=ok", "group.suggestions.seed=error")
	if _, ok := steps[1].Data["upstream_status"]; ok {
		t.Fatalf("SQLite breadcrumb contains an upstream status: %#v", steps[1])
	}

	if _, err := env.DB.Exec(`DROP TRIGGER reject_suggestions`); err != nil {
		t.Fatal(err)
	}
	executeExchange(t, handler, httpExchange{
		method: http.MethodGet, path: route, expectedStatus: http.StatusOK,
		assertions: []assertion{{path: "$[0].title", value: "Cut green beans"}, {path: "$[1]", absent: true}},
	})
	if events := transport.snapshot(); len(events) != 1 {
		t.Fatalf("successful request produced a Sentry event: %d events", len(events))
	}
}

func TestSentryRefreshUpstreamStatus(t *testing.T) {
	transport := useUnsampledSentry(t)
	handler, env := setupTestWithDB(t)
	const marker = "household upstream body"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/external-beans.json" {
			t.Errorf("unexpected upstream request: %s %s", r.Method, r.URL.Path)
		}
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, marker)
	}))
	t.Cleanup(upstream.Close)
	source := product.ExternalSourceOpenFoodFacts
	env.Upstream.Clients[source] = product.NewProductOpenerClientWithHTTPClient(source, upstream.URL, upstream.Client())
	setupExternalProduct("external-beans", "Beans", "Produce", nil)(env)

	executeExchange(t, handler, httpExchange{
		method: http.MethodPost, path: "/api/products/external-beans/refresh", expectedStatus: http.StatusBadGateway,
		assertions: []assertion{
			{path: "$.code", value: "provider_unavailable"},
			{path: "$.error", value: "Open Food Facts isn't responding. Try again later."},
			{path: "$.provider", value: "Open Food Facts"},
		},
		bodyExcludes: []string{marker},
	})
	event := assertOnlySentryFailure(t, transport, "POST /api/products/{id}/refresh", "upstream_http", "product.refresh.upstream", marker)
	steps := assertSentrySteps(t, event, "product.refresh.load=ok", "product.refresh.upstream=error", "product.refresh.mark=ok")
	if got := steps[1].Data["upstream_status"]; got != http.StatusServiceUnavailable {
		t.Fatalf("upstream status = %v, want 503", got)
	}
}

func TestSentrySharedBusySentinel(t *testing.T) {
	transport := useUnsampledSentry(t)
	handler := HandleJSON(func(Request[struct{}, struct{}]) (struct{}, error) {
		return struct{}{}, fmt.Errorf("waiting for work: %w", auth.ErrBusy)
	})
	response := serveJSON(handler, http.MethodPost, "/api/scans", `{}`)
	if response.code != http.StatusServiceUnavailable || response.body != busyBody() {
		t.Fatalf("response = %d %s", response.code, response.body)
	}
	event := assertOnlySentryFailure(t, transport, "", "busy", "http.handler", "waiting for work")
	if event.Level != sentry.LevelWarning || event.Tags["db_busy"] != "true" {
		t.Errorf("busy event level = %s, tags = %v", event.Level, event.Tags)
	}
}

func useUnsampledSentry(t *testing.T) *recordTransport {
	t.Helper()
	previous := sentryTracesSampleRate
	sentryTracesSampleRate = 0
	t.Cleanup(func() { sentryTracesSampleRate = previous })
	transport := &recordTransport{}
	useSentryTransport(t, transport)
	if err := InitSentry(SentrySettings{DSN: fakeSentryDSN}); err != nil {
		t.Fatal(err)
	}
	return transport
}

func assertOnlySentryFailure(t *testing.T, transport *recordTransport, route, category, operation, marker string) *sentry.Event {
	t.Helper()
	events := transport.snapshot()
	if len(events) != 1 || events[0].Type == "transaction" {
		t.Fatalf("want one Sentry error and no transactions, got %+v", events)
	}
	event := events[0]
	if tags := event.Tags; tags["route"] != route || tags["error_category"] != category || tags["error_operation"] != operation {
		t.Errorf("Sentry failure tags = %v", tags)
	}
	raw, err := json.Marshal(event)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), marker) {
		t.Errorf("Sentry event contains household text %q", marker)
	}
	return event
}

func assertSentrySteps(t *testing.T, event *sentry.Event, want ...string) []*sentry.Breadcrumb {
	t.Helper()
	var steps []*sentry.Breadcrumb
	var got []string
	for _, crumb := range event.Breadcrumbs {
		if crumb.Category == operationBreadcrumb {
			steps = append(steps, crumb)
			got = append(got, fmt.Sprintf("%s=%s", crumb.Data["operation"], crumb.Data["result"]))
			if duration, ok := crumb.Data["duration_ms"].(int64); !ok || duration < 0 {
				t.Errorf("invalid operation duration in %#v", crumb.Data)
			}
		}
	}
	if strings.Join(got, ", ") != strings.Join(want, ", ") {
		t.Fatalf("operation breadcrumbs = %v, want %v", got, want)
	}
	return steps
}

func TestScrubSentryRejectsBogusOperationMetadata(t *testing.T) {
	const marker = "household metadata"
	event := scrubSentryEvent(&sentry.Event{
		Tags: map[string]string{"error_category": marker, "error_operation": marker},
		Breadcrumbs: []*sentry.Breadcrumb{
			{Category: operationBreadcrumb, Data: map[string]any{"operation": marker, "result": "ok"}},
			{Category: operationBreadcrumb, Data: map[string]any{"operation": "group.suggestions.seed", "result": marker}},
			{Category: operationBreadcrumb, Type: marker, Message: marker, Data: map[string]any{
				"operation": "product.refresh.upstream", "result": "error", "duration_ms": marker,
				"upstream_status": 600, "body": marker,
			}},
			{Category: operationBreadcrumb, Data: map[string]any{
				"operation": "product.refresh.upstream", "result": "error", "duration_ms": int64(-1),
				"upstream_status": marker,
			}},
		},
	})
	if len(event.Tags) != 0 || len(event.Breadcrumbs) != 2 {
		t.Fatalf("scrubbed tags = %v, breadcrumbs = %v", event.Tags, event.Breadcrumbs)
	}
	for _, crumb := range event.Breadcrumbs {
		if len(crumb.Data) != 2 || crumb.Data["operation"] != "product.refresh.upstream" || crumb.Data["result"] != "error" ||
			crumb.Message != "" || crumb.Type != "" {
			t.Errorf("scrubbed breadcrumb = %#v", crumb)
		}
	}
}
