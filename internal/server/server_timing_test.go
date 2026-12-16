package server

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"
)

func TestServerTimingHeader(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	handler := withServerTiming(inner)
	pattern := regexp.MustCompile(`^app;dur=\d+\.\d$`)

	for _, tc := range []struct {
		path string
		want bool
	}{
		{"/api/inventory", true},
		{"/api/shopping-list", true},
		{"/api/events", false},
		{"/health", false},
		{"/", false},
	} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		got := rec.Header().Get("Server-Timing")
		if tc.want && !pattern.MatchString(got) {
			t.Errorf("%s: Server-Timing = %q, want app;dur=<ms>", tc.path, got)
		}
		if !tc.want && got != "" {
			t.Errorf("%s: Server-Timing = %q, want none", tc.path, got)
		}
	}
}

func TestComposedHandlerStampsServerTimingOnAPIResponses(t *testing.T) {
	composed, _ := buildComposedAndAPIHandlers(t, func(testEnv) {})
	status, header, _ := doRequest(composed, registeredRequest{http.MethodGet, "/api/build", ""})
	if got := header.Get("Server-Timing"); !regexp.MustCompile(`^app;dur=\d+\.\d$`).MatchString(got) {
		t.Fatalf("GET /api/build (status %d): Server-Timing = %q, want app;dur=<ms>", status, got)
	}
	_, header, _ = doRequest(composed, registeredRequest{http.MethodGet, "/health", ""})
	if got := header.Get("Server-Timing"); got != "" {
		t.Fatalf("GET /health: Server-Timing = %q, want none", got)
	}
}

func TestServerTimingOnFlushedAndImplicitResponses(t *testing.T) {
	for name, inner := range map[string]http.HandlerFunc{
		"write only": func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("x")) },
		"flush only": func(w http.ResponseWriter, _ *http.Request) { w.(http.Flusher).Flush() },
	} {
		rec := httptest.NewRecorder()
		withServerTiming(inner).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/build", nil))
		if rec.Header().Get("Server-Timing") == "" {
			t.Errorf("%s: missing Server-Timing", name)
		}
	}
}
