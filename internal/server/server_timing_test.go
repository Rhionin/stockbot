package server

import (
	"context"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func serverTimingMillis(t *testing.T, h http.Header) float64 {
	t.Helper()
	v := h.Get("Server-Timing")
	rest, ok := strings.CutPrefix(v, "app;dur=")
	if !ok {
		t.Fatalf("Server-Timing = %q, want app;dur=<ms>", v)
	}
	ms, err := strconv.ParseFloat(rest, 64)
	if err != nil || ms < 0 {
		t.Fatalf("Server-Timing duration %q is not a non-negative number", rest)
	}
	return ms
}

func TestServerTimingOnAPIResponses(t *testing.T) {
	slow := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		// Measured on the same monotonic clock as the middleware, so the
		// reported duration is at least 20ms without depending on the timer.
		for start := time.Now(); time.Since(start) < 20*time.Millisecond; {
		}
		_, _ = w.Write([]byte("ok"))
	})
	rec := httptest.NewRecorder()
	withServerTiming(slow).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/inventory", nil))
	if ms := serverTimingMillis(t, rec.Header()); ms < 20 {
		t.Fatalf("app;dur=%v, want at least the handler's 20ms sleep", ms)
	}
	if rec.Body.String() != "ok" {
		t.Fatalf("body = %q", rec.Body.String())
	}

	errH := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNotFound) })
	rec = httptest.NewRecorder()
	withServerTiming(errH).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/missing", nil))
	serverTimingMillis(t, rec.Header())
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d", rec.Code)
	}
}

func TestServerTimingSkipsStreamTunnelAndPages(t *testing.T) {
	h := withServerTiming(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		_, _ = w.Write([]byte(": hi\n\n"))
	}))
	for _, path := range []string{"/api/events", sentryproxy.TunnelPath, "/", "/health"} {
		sr := newStreamRecorder()
		h.ServeHTTP(sr, httptest.NewRequest(http.MethodGet, path, nil))
		if got := sr.Header().Get("Server-Timing"); got != "" {
			t.Errorf("%s: Server-Timing = %q, want none", path, got)
		}
		if !strings.Contains(sr.Body(), ": hi") {
			t.Errorf("%s: body %q lost the streamed frame", path, sr.Body())
		}
	}

	sr := newStreamRecorder()
	h.ServeHTTP(sr, httptest.NewRequest(http.MethodGet, "/api/other", nil))
	serverTimingMillis(t, sr.Header())
	if !strings.Contains(sr.Body(), ": hi") {
		t.Errorf("flush through the wrapper lost the body: %q", sr.Body())
	}
}

func TestNewHandlerAddsServerTimingToAPIRoutesOnly(t *testing.T) {
	handler, _ := NewHandler(nil, nil, nil, setupTestDB(t))

	api := callAPI(handler, http.MethodGet, "/api/inventory", "")
	if api.Code == http.StatusNotFound {
		t.Fatalf("GET /api/inventory = 404, want a routed response")
	}
	serverTimingMillis(t, api.Header())

	for _, path := range []string{"/api/events", "/health"} {
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil).WithContext(ctx))
		if got := rec.Header().Get("Server-Timing"); got != "" {
			t.Errorf("%s: Server-Timing = %q, want none", path, got)
		}
	}
}
