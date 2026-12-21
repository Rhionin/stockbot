package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
)

func TestSentryTunnelLoginAndSyncExemption(t *testing.T) {
	const token = "sync-token-value-ok"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(upstream.Close)

	db := setupTestDB(t)
	svc := auth.NewService(db, t.TempDir())
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil,
		WithAccounts(svc, site),
		WithSyncToken(token),
		WithSentryTunnel(sentryproxy.TunnelConfig{
			IngestHost: "o1.ingest.example",
			ProjectIDs: map[string]struct{}{"123": {}},
			Client:     &http.Client{Transport: rewriteHost(upstream.URL)},
		}),
	)

	open := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(envelope("https://key@o1.ingest.example/123")))
	open.Header.Set("Content-Type", sentryEnvelopeMediaType)
	open = open.WithContext(app.WithEntry(open.Context(), app.EntryPublic))
	open.Header.Set("Authorization", "Bearer "+token)
	openRec := httptest.NewRecorder()
	handler.ServeHTTP(openRec, open)
	if openRec.Code != http.StatusNoContent {
		t.Fatalf("tunnel status = %d body %s", openRec.Code, openRec.Body.String())
	}

	closed := httptest.NewRequest(http.MethodPost, "/api/products", strings.NewReader(`{"name":"Nope"}`))
	closed.Header.Set("Content-Type", "application/json")
	closed = closed.WithContext(app.WithEntry(closed.Context(), app.EntryPublic))
	closedRec := httptest.NewRecorder()
	handler.ServeHTTP(closedRec, closed)
	if closedRec.Code != http.StatusUnauthorized {
		t.Fatalf("products without a session = %d", closedRec.Code)
	}

	syncOnly := httptest.NewRequest(http.MethodPost, "/api/products", strings.NewReader(`{"name":"Nope"}`))
	syncOnly.Header.Set("Content-Type", "application/json")
	syncOnly.Header.Set("Authorization", "Bearer "+token)
	syncOnly = syncOnly.WithContext(app.WithEntry(syncOnly.Context(), app.EntryPublic))
	syncRec := httptest.NewRecorder()
	handler.ServeHTTP(syncRec, syncOnly)
	if syncRec.Code != http.StatusForbidden {
		t.Fatalf("sync token on products = %d body %s", syncRec.Code, syncRec.Body.String())
	}

	hidden, _ := setupTestWithContributor(t, nil)
	miss := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(envelope("https://key@o1.ingest.example/123")))
	miss.Header.Set("Content-Type", sentryEnvelopeMediaType)
	miss = miss.WithContext(app.WithEntry(miss.Context(), app.EntryPublic))
	missRec := httptest.NewRecorder()
	hidden.ServeHTTP(missRec, miss)
	if missRec.Code != http.StatusNotFound {
		t.Fatalf("unconfigured tunnel = %d", missRec.Code)
	}
}

func tunnelReq(body, ip string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(body))
	req.Header.Set("Content-Type", sentryEnvelopeMediaType)
	req.Header.Set(entryHeader, entryPublic)
	req.Header.Set(clientIPHeader, ip)
	req.RemoteAddr = "10.0.0.8:1234"
	return req
}

func TestSentryTunnelUsesPantryClientIP(t *testing.T) {
	handler := sentryproxy.NewTunnel(sentryproxy.TunnelConfig{
		IngestHost: "o1.ingest.example",
		ProjectIDs: map[string]struct{}{"123": {}},
		Client:     okTransport(),
		PerIP:      1,
		Global:     10,
		ClientKey:  clientKey,
	})
	body := envelope("https://public@o1.ingest.example/123")
	for i, ip := range []string{"198.51.100.10", "198.51.100.11"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, tunnelReq(body, ip))
		if rec.Code != http.StatusNoContent {
			t.Fatalf("client %d status = %d", i, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, tunnelReq(body, "198.51.100.10"))
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("repeat status = %d", rec.Code)
	}

	// Caddy replaces X-Forwarded-For with the visitor. Two visitors behind
	// the same proxy address are two buckets. A repeat of the first is not.
	shared := sentryproxy.NewTunnel(sentryproxy.TunnelConfig{
		IngestHost: "o1.ingest.example",
		ProjectIDs: map[string]struct{}{"123": {}},
		Client:     okTransport(),
		PerIP:      1,
		Global:     5,
		ClientKey:  clientKey,
	})
	a := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(body))
	a.Header.Set("Content-Type", sentryEnvelopeMediaType)
	a.Header.Set("X-Forwarded-For", "203.0.113.5")
	a.RemoteAddr = "10.0.0.8:4000"
	aRec := httptest.NewRecorder()
	shared.ServeHTTP(aRec, a)
	if aRec.Code != http.StatusNoContent {
		t.Fatalf("first proxy status = %d", aRec.Code)
	}
	b := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(body))
	b.Header.Set("Content-Type", sentryEnvelopeMediaType)
	b.Header.Set("X-Forwarded-For", "203.0.113.6")
	b.RemoteAddr = "10.0.0.8:4001"
	bRec := httptest.NewRecorder()
	shared.ServeHTTP(bRec, b)
	if bRec.Code != http.StatusNoContent {
		t.Fatalf("forwarded-for status = %d, want a bucket per visitor", bRec.Code)
	}
	again := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(body))
	again.Header.Set("Content-Type", sentryEnvelopeMediaType)
	again.Header.Set("X-Forwarded-For", "203.0.113.5")
	again.RemoteAddr = "10.0.0.8:4002"
	againRec := httptest.NewRecorder()
	shared.ServeHTTP(againRec, again)
	if againRec.Code != http.StatusTooManyRequests {
		t.Fatalf("repeat visitor status = %d, want the first visitor's bucket", againRec.Code)
	}
}

func TestSentryTunnelGlobalLimit(t *testing.T) {
	handler := sentryproxy.NewTunnel(sentryproxy.TunnelConfig{
		IngestHost: "o1.ingest.example",
		ProjectIDs: map[string]struct{}{"123": {}},
		Client:     okTransport(),
		PerIP:      5,
		Global:     2,
		ClientKey:  clientKey,
	})
	body := envelope("https://key@o1.ingest.example/123")
	for _, ip := range []string{"192.0.2.1", "192.0.2.2"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, tunnelReq(body, ip))
		if rec.Code != http.StatusNoContent {
			t.Fatalf("%s status = %d", ip, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, tunnelReq(body, "192.0.2.3"))
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("global status = %d", rec.Code)
	}
}

func TestSentryTunnelRouteMatchesProxyPath(t *testing.T) {
	if sentryTunnelRoute != sentryproxy.TunnelPath {
		t.Fatalf("route %q differs from sentryproxy.TunnelPath %q", sentryTunnelRoute, sentryproxy.TunnelPath)
	}
}
