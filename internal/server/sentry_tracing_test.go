package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/getsentry/sentry-go"
	"github.com/go-json-experiment/json"
)

const (
	tracingTraceID = "0af7651916cd43dd8448eb211c80319c"
	tracingSpanID  = "b7ad6b7169203331"
)

func tracedInventoryTransactions(t *testing.T, rate float64, mutate func(*http.Request)) (*httptest.ResponseRecorder, []*sentry.Event) {
	t.Helper()
	prevRate := sentryTracesSampleRate
	sentryTracesSampleRate = rate
	t.Cleanup(func() { sentryTracesSampleRate = prevRate })
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := InitSentry(SentrySettings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}
	db := setupTestDB(t)
	handler, _ := NewHandler(product.NewCatalog(db), nil, nil, db)
	req := httptest.NewRequest(http.MethodGet, "/api/inventory", nil)
	if mutate != nil {
		mutate(req)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	FlushSentry()
	var txs []*sentry.Event
	for _, e := range tr.snapshot() {
		if e.Type == "transaction" {
			txs = append(txs, e)
		}
	}
	return rec, txs
}

func TestInventoryTransactionIsNamedByRouteTemplate(t *testing.T) {
	rec, txs := tracedInventoryTransactions(t, 1, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	if len(txs) != 1 || txs[0].Transaction != "GET /api/inventory" {
		var names []string
		for _, e := range txs {
			names = append(names, e.Transaction)
		}
		t.Fatalf("transactions = %v", names)
	}
}

// The session gate clones the request, so only a signed-in request locks
// the route-template name: without it the transaction is "GET <unmatched>".
func TestSignedInInventoryTransactionIsNamedByRouteTemplate(t *testing.T) {
	prevRate := sentryTracesSampleRate
	sentryTracesSampleRate = 1
	t.Cleanup(func() { sentryTracesSampleRate = prevRate })
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := InitSentry(SentrySettings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatalf("init: %v", err)
	}
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "pantry.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site, err := app.LoadRuntimeConfig(func(key string) string {
		if key == "APP_BASE_URL" {
			return "https://pantry.test"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
	accountsDo(handler, http.MethodGet, "/setup", "", nil, app.EntryPublic, "")
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	if rec := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Ada Lovelace", "email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, ""); rec.Code != http.StatusOK {
		t.Fatalf("setup = %d %s", rec.Code, rec.Body.String())
	}
	login := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	if login.Code != http.StatusOK {
		t.Fatalf("login = %d %s", login.Code, login.Body.String())
	}
	cookie := cookieFrom(t, login, site.SessionCookie().Name)
	FlushSentry()
	before := len(tr.snapshot())

	rec := accountsDo(handler, http.MethodGet, "/api/inventory", cookie, nil, app.EntryPublic, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("inventory = %d %s", rec.Code, rec.Body.String())
	}
	FlushSentry()
	var names []string
	for _, e := range tr.snapshot()[before:] {
		if e.Type == "transaction" {
			names = append(names, e.Transaction)
		}
	}
	if len(names) != 1 || names[0] != "GET /api/inventory" {
		t.Fatalf("transactions = %v", names)
	}
}

func TestTraceparentSampledParentIsKeptEvenAtZeroRate(t *testing.T) {
	for name, header := range map[string]func(*http.Request){
		"traceparent": func(r *http.Request) {
			r.Header.Set("traceparent", "00-"+tracingTraceID+"-"+tracingSpanID+"-01")
		},
		"sentry-trace": func(r *http.Request) {
			r.Header.Set("sentry-trace", tracingTraceID+"-"+tracingSpanID+"-1")
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, txs := tracedInventoryTransactions(t, 0, header)
			if len(txs) != 1 {
				t.Fatalf("transactions = %d, want 1", len(txs))
			}
			trace := txs[0].Contexts["trace"]
			if got := fmt.Sprint(trace["trace_id"]); got != tracingTraceID {
				t.Fatalf("trace id = %v, want %s", trace["trace_id"], tracingTraceID)
			}
		})
	}
}

func TestTraceparentUnsampledParentIsNotSentAtFullRate(t *testing.T) {
	for name, header := range map[string]func(*http.Request){
		"traceparent": func(r *http.Request) {
			r.Header.Set("traceparent", "00-"+tracingTraceID+"-"+tracingSpanID+"-00")
		},
		"sentry-trace": func(r *http.Request) {
			r.Header.Set("sentry-trace", tracingTraceID+"-"+tracingSpanID+"-0")
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, txs := tracedInventoryTransactions(t, 1, header)
			if len(txs) != 0 {
				t.Fatalf("sampled=0 parent produced %d transactions", len(txs))
			}
		})
	}
}

func TestSentrySettingsTraceRates(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	prod := LoadSentrySettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN}))
	if prod.TracesSampleRate != 0.1 || prod.BrowserTracesSampleRate != 0.2 {
		t.Fatalf("production rates = %v %v", prod.TracesSampleRate, prod.BrowserTracesSampleRate)
	}
	dev := LoadSentrySettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_ENVIRONMENT": "development"}))
	if dev.TracesSampleRate != 1 || dev.BrowserTracesSampleRate != 1 {
		t.Fatalf("development rates = %v %v", dev.TracesSampleRate, dev.BrowserTracesSampleRate)
	}
	custom := LoadSentrySettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_TRACES_SAMPLE_RATE": "0.5", "SENTRY_BROWSER_TRACES_SAMPLE_RATE": "0"}))
	if custom.TracesSampleRate != 0.5 || custom.BrowserTracesSampleRate != 0 {
		t.Fatalf("custom rates = %v %v", custom.TracesSampleRate, custom.BrowserTracesSampleRate)
	}
	bad := LoadSentrySettings(env(map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_TRACES_SAMPLE_RATE": "7"}))
	if bad.TracesSampleRate != 0.1 {
		t.Fatalf("out-of-range rate = %v", bad.TracesSampleRate)
	}
}

func TestClientConfigReturnsBrowserDSN(t *testing.T) {
	const browserDSN = "https://browserkey@o1.ingest.example/456"
	cases := []struct {
		name string
		env  map[string]string
		want string
	}{
		{"default uses SENTRY_DSN", map[string]string{"SENTRY_DSN": fakeSentryDSN}, fakeSentryDSN},
		{"browser DSN preferred", map[string]string{"SENTRY_DSN": fakeSentryDSN, "SENTRY_BROWSER_DSN": browserDSN}, browserDSN},
		{"both unset", map[string]string{}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			settings := LoadSentrySettings(func(k string) string { return tc.env[k] })
			db := setupTestDB(t)
			handler, _ := NewHandler(product.NewCatalog(db), nil, nil, db, WithSentryBrowser(settings.BrowserConfig()))
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/client-config", nil))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
			}
			var body clientConfigResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Sentry.DSN != tc.want {
				t.Fatalf("dsn = %q, want %q", body.Sentry.DSN, tc.want)
			}
			if tc.want != "" && !strings.Contains(rec.Body.String(), "tracesSampleRate") {
				t.Fatalf("body = %s", rec.Body.String())
			}
		})
	}
}

func TestBrowserCSPKeepsConnectSrcSelf(t *testing.T) {
	if !strings.HasSuffix(browserCSP, "connect-src 'self'") {
		t.Fatalf("connect-src must stay 'self' so Sentry goes through the tunnel: %s", browserCSP)
	}
}
