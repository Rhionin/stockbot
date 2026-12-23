package server

import (
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
)

// tracedPantry serves the real pantry pools (one writer, a reader pool) on a
// seeded file with Sentry tracing at 1.
func tracedPantry(t *testing.T, readConns int, opts ...Option) (http.Handler, *recordTransport, *sql.DB, *sql.DB) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "pantry.db")
	seed := openMigratedDB(t, path)
	seed.Close()
	writer, reader, err := app.OpenPantryN(path, readConns)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { writer.Close(); reader.Close() })
	t.Cleanup(sentryproxy.UseTracesSampleRate(1))
	tr := &recordTransport{}
	useSentryTransport(t, tr)
	if err := sentryproxy.Init(sentryproxy.Settings{DSN: fakeSentryDSN, Environment: "test", IngestHost: "o1.ingest.example"}); err != nil {
		t.Fatal(err)
	}
	handler, _ := NewHandler(product.NewCatalog(writer), nil, nil, writer, append(opts, WithReadDB(reader))...)
	return handler, tr, writer, reader
}

func TestRestockTransactionHasStatementAndPhaseSpans(t *testing.T) {
	handler, tr, _, _ := tracedPantry(t, 4)
	seed := exchangeJSON(t, handler, http.MethodPost, "/api/products", `{"name":"Zebra Oats 4417"}`, http.StatusCreated)
	_ = seed
	exchangeJSON(t, handler, http.MethodGet, "/api/restock", "", http.StatusOK)
	tx := transactionNamed(t, tr, "GET /api/restock")
	var queries int
	phases := map[string]bool{}
	for _, s := range tx.Spans {
		switch s.Op {
		case "db.sql.query":
			queries++
			if spanData(s, "db.system") != "sqlite" || spanData(s, "db.pool") == "<nil>" || spanData(s, "db.operation") == "" {
				t.Fatalf("span data = %v", s.Data)
			}
			stmt := spanData(s, "db.statement")
			if strings.Contains(stmt, "Zebra") || strings.Contains(stmt, "4417") {
				t.Fatalf("statement leaks a value: %s", stmt)
			}
		default:
			phases[s.Op] = true
		}
	}
	if queries == 0 {
		t.Fatal("restock transaction has no db.sql.query spans")
	}
	for _, want := range []string{"restock.load", "restock.plan", "restock.assemble"} {
		if !phases[want] {
			t.Errorf("missing %s span; have %v", want, phases)
		}
	}
}

// A GET must never touch the single writer connection.
func TestFirstLoadRoutesDoNotQueryThroughTheWriter(t *testing.T) {
	handler, tr, _, _ := tracedPantry(t, 4)
	exchangeJSON(t, handler, http.MethodPost, "/api/products", `{"name":"Zebra Oats 4417"}`, http.StatusCreated)
	for _, route := range firstLoadRoutes {
		exchangeJSON(t, handler, http.MethodGet, route, "", http.StatusOK)
	}
	for _, route := range firstLoadRoutes {
		t.Run(route, func(t *testing.T) {
			exchangeJSON(t, handler, http.MethodGet, route, "", http.StatusOK)
			tx := transactionNamed(t, tr, "GET "+route)
			readerQueries := 0
			for _, s := range tx.Spans {
				if s.Op != "db.sql.query" {
					continue
				}
				if spanData(s, "db.pool") == app.PoolWriter {
					t.Errorf("%s read through the writer: %s", route, spanData(s, "db.statement"))
				}
				readerQueries++
			}
			if readerQueries == 0 && route != "/api/settings/supply" {
				t.Errorf("%s ran no traced statements", route)
			}
		})
	}
}

func TestRepeatedPushSubscriptionSkipsTheWrite(t *testing.T) {
	handler, tr, _, _ := tracedPantry(t, 4, WithPush(testPushConfig(t, nil)))
	post := func(endpoint string) {
		body := `{"endpoint":"` + endpoint + `","keys":{"p256dh":"p256dh-key","auth":"auth-key"},"deviceId":"dev-1"}`
		req := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(body))
		req.Header.Set("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel; wv) AppleWebKit")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("subscribe = %d %s", rec.Code, rec.Body.String())
		}
	}
	var txs []*sentry.Event
	collect := func() {
		sentryproxy.Flush()
		txs = txs[:0]
		for _, e := range tr.snapshot() {
			if e.Type == "transaction" && e.Transaction == "POST /api/push/subscriptions" {
				txs = append(txs, e)
			}
		}
	}
	post("https://push.example/one")
	post("https://push.example/one")
	post("https://push.example/two")
	post("https://push.example/two")
	collect()
	if len(txs) != 4 {
		t.Fatalf("transactions = %d", len(txs))
	}
	want := []struct {
		writes  int
		changed string
	}{{1, "true"}, {0, "false"}, {1, "true"}, {0, "false"}}
	for i, w := range want {
		if got := pushWrites(txs[i]); got != w.writes {
			t.Errorf("request %d wrote %d times, want %d", i, got, w.writes)
		}
		if txs[i].Tags["push.changed"] != w.changed || txs[i].Tags["client"] != "android-webview" {
			t.Errorf("request %d tags = %v", i, txs[i].Tags)
		}
	}
}

func TestSlowReaderShowsPoolWaitSpan(t *testing.T) {
	handler, tr, _, reader := tracedPantry(t, 1)
	conn, err := reader.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		req := httptest.NewRequest(http.MethodGet, "/api/products", nil)
		handler.ServeHTTP(httptest.NewRecorder(), req)
	}()
	// WHY: the request must be waiting on the pool before the connection is returned, and the pool exposes no signal for that; the wait time is what the span records.
	time.Sleep(150 * time.Millisecond)
	conn.Close()
	wg.Wait()
	tx := transactionNamed(t, tr, "GET /api/products")
	for _, s := range tx.Spans {
		if s.Op == "db.pool.wait" && spanData(s, "db.pool") == app.PoolReader {
			return
		}
	}
	t.Fatalf("no reader db.pool.wait span in %d spans", len(tx.Spans))
}

// firstLoadRoutes are the GETs the Inventory page fetches in parallel.
var firstLoadRoutes = []string{
	"/api/inventory",
	"/api/products",
	"/api/groups",
	"/api/restock",
	"/api/group-suggestions",
	"/api/settings/supply",
	"/api/scans",
	"/api/history",
}

func transactionNamed(t *testing.T, tr *recordTransport, name string) *sentry.Event {
	t.Helper()
	sentryproxy.Flush()
	var found *sentry.Event
	for _, e := range tr.snapshot() {
		if e.Type == "transaction" && e.Transaction == name {
			found = e
		}
	}
	if found != nil {
		return found
	}
	t.Fatalf("no transaction %q", name)
	return nil
}

func pushWrites(tx *sentry.Event) int {
	n := 0
	for _, s := range tx.Spans {
		if s.Op == "db.sql.query" && strings.Contains(spanData(s, "db.statement"), "INSERT INTO push_subscriptions") {
			n++
		}
	}
	return n
}

func spanData(s *sentry.Span, key string) string {
	return fmt.Sprint(s.Data[key])
}
