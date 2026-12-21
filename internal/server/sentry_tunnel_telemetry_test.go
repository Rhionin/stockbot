package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
)

func TestSentryTunnelTelemetry(t *testing.T) {
	const goodDSN = "https://secretkey@o1.ingest.example/123"
	profileEnvelope := `{"dsn":"` + goodDSN + `"}` + "\n" + `{"type":"profile"}` + "\n" + `{"message":"Oat Milk"}` + "\n"

	type tunnelCase struct {
		name        string
		cfg         sentryproxy.TunnelConfig
		contentType string
		body        string
		wantStatus  int
		wantReason  string
		wantProject string
	}
	cases := []tunnelCase{
		{name: "content type", contentType: "application/json", body: envelope(goodDSN), wantStatus: http.StatusBadRequest, wantReason: "content_type"},
		{name: "too large", cfg: sentryproxy.TunnelConfig{MaxBody: 40}, body: envelope(goodDSN), wantStatus: http.StatusRequestEntityTooLarge, wantReason: "too_large"},
		{name: "invalid envelope", body: "not an envelope", wantStatus: http.StatusBadRequest, wantReason: "invalid_envelope"},
		{name: "dsn host", body: envelope("https://secretkey@evil.example/123"), wantStatus: http.StatusForbidden, wantReason: "dsn_host", wantProject: "123"},
		{name: "project not listed", body: envelope("https://secretkey@o1.ingest.example/999"), wantStatus: http.StatusForbidden, wantReason: "project_not_listed", wantProject: "999"},
		{name: "public key", cfg: sentryproxy.TunnelConfig{PublicKeys: map[string]struct{}{"otherkey": {}}}, body: envelope(goodDSN), wantStatus: http.StatusForbidden, wantReason: "public_key", wantProject: "123"},
		{name: "item type", body: profileEnvelope, wantStatus: http.StatusBadRequest, wantReason: "item_type", wantProject: "123"},
		{name: "upstream error", cfg: sentryproxy.TunnelConfig{Client: &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("connection refused")
		})}}, body: envelope(goodDSN), wantStatus: http.StatusBadGateway, wantReason: "upstream_error", wantProject: "123"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var ingestCalls int
			cfg := tc.cfg
			cfg.IngestHost = "o1.ingest.example"
			cfg.ProjectIDs = map[string]struct{}{"123": {}}
			if cfg.Client == nil {
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					ingestCalls++
					w.WriteHeader(http.StatusNoContent)
				}))
				t.Cleanup(upstream.Close)
				cfg.Client = &http.Client{Transport: rewriteHost(upstream.URL)}
			}
			handler, _ := setupTestWithContributor(t, nil, WithSentryTunnel(cfg))

			contentType := tc.contentType
			if contentType == "" {
				contentType = sentryEnvelopeMediaType
			}
			rec := postTunnelPublic(handler, tc.body, contentType)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d, body %s", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if ingestCalls != 0 {
				t.Fatalf("refused envelope reached ingest %d times", ingestCalls)
			}

			snap := getTelemetry(t, handler)
			tunnel := snap.SentryTunnel
			if tunnel.Forwarded != 0 {
				t.Fatalf("forwarded = %d, want 0", tunnel.Forwarded)
			}
			for reason, n := range tunnel.Refused {
				want := int64(0)
				if reason == tc.wantReason {
					want = 1
				}
				if n != want {
					t.Fatalf("refused[%s] = %d, want %d (all %+v)", reason, n, want, tunnel.Refused)
				}
			}
			if _, ok := tunnel.Refused[tc.wantReason]; !ok {
				t.Fatalf("refused has no %q key: %+v", tc.wantReason, tunnel.Refused)
			}
			last := tunnel.LastRefusal
			if last == nil || last.Reason != tc.wantReason || last.ProjectID != tc.wantProject || last.At == "" {
				t.Fatalf("lastRefusal = %+v, want reason %q project %q", last, tc.wantReason, tc.wantProject)
			}

			raw, err := json.Marshal(snap.SentryTunnel)
			if err != nil {
				t.Fatal(err)
			}
			for _, secret := range []string{"secretkey", "evil.example", "o1.ingest", "Oat Milk", "https://"} {
				if strings.Contains(string(raw), secret) {
					t.Fatalf("sentryTunnel section leaks %q: %s", secret, raw)
				}
			}
		})
	}

	t.Run("rate limited", func(t *testing.T) {
		var ingestCalls int
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ingestCalls++
			w.WriteHeader(http.StatusNoContent)
		}))
		t.Cleanup(upstream.Close)
		handler, _ := setupTestWithContributor(t, nil, WithSentryTunnel(sentryproxy.TunnelConfig{
			IngestHost: "o1.ingest.example",
			ProjectIDs: map[string]struct{}{"123": {}},
			Client:     &http.Client{Transport: rewriteHost(upstream.URL)},
			PerIP:      1,
		}))

		if rec := postTunnelPublic(handler, envelope(goodDSN), sentryEnvelopeMediaType); rec.Code != http.StatusNoContent {
			t.Fatalf("first status = %d", rec.Code)
		}
		if rec := postTunnelPublic(handler, envelope(goodDSN), sentryEnvelopeMediaType); rec.Code != http.StatusTooManyRequests {
			t.Fatalf("second status = %d", rec.Code)
		}
		if ingestCalls != 1 {
			t.Fatalf("ingest calls = %d, want 1", ingestCalls)
		}
		tunnel := getTelemetry(t, handler).SentryTunnel
		if tunnel.Refused["rate_limited"] != 1 || tunnel.LastRefusal == nil || tunnel.LastRefusal.Reason != "rate_limited" {
			t.Fatalf("tunnel = %+v", tunnel)
		}
	})

	t.Run("forwarded", func(t *testing.T) {
		var ingestCalls int
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ingestCalls++
			w.WriteHeader(http.StatusNoContent)
		}))
		t.Cleanup(upstream.Close)
		handler, _ := setupTestWithContributor(t, nil, WithSentryTunnel(sentryproxy.TunnelConfig{
			IngestHost: "o1.ingest.example",
			ProjectIDs: map[string]struct{}{"123": {}},
			Client:     &http.Client{Transport: rewriteHost(upstream.URL)},
		}))

		for i := 0; i < 2; i++ {
			if rec := postTunnelPublic(handler, envelope(goodDSN), sentryEnvelopeMediaType); rec.Code != http.StatusNoContent {
				t.Fatalf("status = %d", rec.Code)
			}
		}
		tunnel := getTelemetry(t, handler).SentryTunnel
		if ingestCalls != 2 || tunnel.Forwarded != 2 || tunnel.UpstreamStatus["204"] != 2 {
			t.Fatalf("ingest %d, tunnel %+v", ingestCalls, tunnel)
		}
		if tunnel.LastRefusal != nil {
			t.Fatalf("lastRefusal = %+v, want none", tunnel.LastRefusal)
		}
	})
}

func TestTelemetryNamesMatchedRoutes(t *testing.T) {
	handler, _ := setupTestWithDB(t)

	for _, path := range []string{"/api/inventory", "/api/no-such-route"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	}

	counts := map[string]int64{}
	for _, route := range getTelemetry(t, handler).HTTP.Routes {
		counts[route.Route] = route.Requests
	}
	if counts["GET /api/inventory"] != 1 || counts["GET unmatched"] != 1 {
		t.Fatalf("routes = %+v", counts)
	}
}

func postTunnelPublic(handler http.Handler, body, contentType string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, sentryproxy.TunnelPath, strings.NewReader(body))
	req.Header.Set("Content-Type", contentType)
	req.RemoteAddr = "203.0.113.8:1234"
	req = req.WithContext(app.WithEntry(req.Context(), app.EntryPublic))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}
