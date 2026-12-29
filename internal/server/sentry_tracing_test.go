package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
)

const (
	tracingTraceID = "0af7651916cd43dd8448eb211c80319c"
	tracingSpanID  = "b7ad6b7169203331"
)

func tracedInventoryTransactions(t *testing.T, rate float64, mutate func(*http.Request)) (*httptest.ResponseRecorder, []*sentry.Event) {
	t.Helper()
	t.Cleanup(sentryproxy.UseTracesSampleRate(rate))
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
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
	sentryproxy.Flush()
	var txs []*sentry.Event
	for _, e := range tr.snapshot() {
		if e.Type == "transaction" {
			txs = append(txs, e)
		}
	}
	return rec, txs
}

// The session gate clones the request, so only a signed-in request locks
// the route-template name: without it the transaction is "GET <unmatched>".
func TestSignedInInventoryTransactionIsNamedByRouteTemplate(t *testing.T) {
	t.Cleanup(sentryproxy.UseTracesSampleRate(1))
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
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
	sentryproxy.Flush()
	before := len(tr.snapshot())

	rec := accountsDo(handler, http.MethodGet, "/api/inventory", cookie, nil, app.EntryPublic, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("inventory = %d %s", rec.Code, rec.Body.String())
	}
	sentryproxy.Flush()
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
			settings := sentryproxy.LoadSettings(func(k string) string { return tc.env[k] })
			db := setupTestDB(t)
			handler, _ := NewHandler(product.NewCatalog(db), nil, nil, db, WithSentryBrowser(BrowserConfigFor(settings)))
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

func TestBrowserCSPConnectSrcIsSelfPlusFactsDatabases(t *testing.T) {
	want := "connect-src 'self' https://world.openfoodfacts.org https://world.openproductsfacts.org https://world.openbeautyfacts.org https://world.openpetfoodfacts.org"
	if !strings.HasSuffix(browserCSP, want) {
		t.Fatalf("connect-src must be 'self' plus the four Facts databases and nothing else: %s", browserCSP)
	}
}

func TestBrowserCSPMatchesBothCaddyfiles(t *testing.T) {
	for _, name := range []string{"Caddyfile", "Caddyfile.tunnel"} {
		raw, err := os.ReadFile(filepath.Join("..", "..", "deploy", name))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(raw), `Content-Security-Policy "`+browserCSP+`"`) {
			t.Errorf("deploy/%s has a Content-Security-Policy that differs from browserCSP", name)
		}
	}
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
