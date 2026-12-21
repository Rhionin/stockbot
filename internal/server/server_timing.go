package server

import (
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// withServerTiming adds Server-Timing: app;dur=<ms> to /api/ responses so the
// browser can tell time spent in the app from time spent in front of it
// (tunnel, proxy). The event stream and the Sentry tunnel are left alone.
func withServerTiming(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !wantsServerTiming(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		rec := &recordingResponseWriter{ResponseWriter: w, status: http.StatusOK}
		rec.beforeHeader = func() {
			ms := float64(time.Since(start).Microseconds()) / 1000
			w.Header().Set("Server-Timing", "app;dur="+strconv.FormatFloat(ms, 'f', 1, 64))
		}
		next.ServeHTTP(rec, r)
	})
}

func wantsServerTiming(path string) bool {
	if !strings.HasPrefix(path, "/api/") {
		return false
	}
	return path != "/api/events" && path != sentryproxy.TunnelPath
}
