package server

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/telemetry"
)

// publishObserver adapts the broadcaster's callbacks onto the telemetry registry.
type publishObserver struct {
	reg *telemetry.Registry
}

func (o publishObserver) Published(eventType string, subscribers, enqueued, dropped int) {
	if o.reg == nil {
		return
	}
	o.reg.ObservePublish(eventType, subscribers, enqueued, dropped)
}

func (o publishObserver) MarshalFailed(eventType string) {
	if o.reg == nil {
		return
	}
	o.reg.ObserveMarshalFailure(eventType)
}

// observeHTTP records latency and status for finished requests without
// changing the response. Event streams are tracked separately: their lifetime
// is the connection, not a page load.
func observeHTTP(reg *telemetry.Registry, next http.Handler) http.Handler {
	if reg == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		// Middleware clones the request, so the mux's pattern comes back in
		// the holder recordRoutePattern fills. withSentry may have set one up.
		holder, ok := r.Context().Value(sentryPatternKey{}).(*sentryPatternHolder)
		if !ok {
			holder = &sentryPatternHolder{}
			r = r.WithContext(context.WithValue(r.Context(), sentryPatternKey{}, holder))
		}
		rec := &recordingResponseWriter{ResponseWriter: w, status: http.StatusOK}
		var firstByte time.Duration
		rec.onHeader = func(status int, at time.Time) {
			firstByte = at.Sub(start)
			if r.Pattern == "GET /api/events" && status == http.StatusOK {
				reg.ObserveStreamOpen(at.Sub(start))
			}
		}
		next.ServeHTTP(rec, r)
		if r.Pattern == "GET /api/events" && rec.status == http.StatusOK {
			reg.ObserveStreamClose()
			return
		}
		reg.ObserveHTTPFirstByte(routeKey(r, holder.get()), rec.status, time.Since(start), firstByte)
	})
}

func routeKey(r *http.Request, matched string) string {
	pattern := r.Pattern
	if pattern == "" {
		pattern = matched
	}
	if pattern != "" {
		if strings.Contains(pattern, " ") {
			return pattern
		}
		return r.Method + " " + pattern
	}
	return r.Method + " unmatched"
}

// recordingResponseWriter captures the status code and the moment headers are
// sent. It forwards Flush and Unwrap so event streams and http.ResponseController
// keep working through the wrapper.
type recordingResponseWriter struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
	onHeader    func(status int, at time.Time)
	// beforeHeader runs just before the header is first written, while
	// response headers can still be set.
	beforeHeader func()
}

func (w *recordingResponseWriter) WriteHeader(code int) {
	if !w.wroteHeader && w.beforeHeader != nil {
		w.beforeHeader()
	}
	w.note(code)
	w.ResponseWriter.WriteHeader(code)
}

func (w *recordingResponseWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		if w.beforeHeader != nil {
			w.beforeHeader()
		}
		w.note(http.StatusOK)
	}
	return w.ResponseWriter.Write(b)
}

func (w *recordingResponseWriter) Flush() {
	if !w.wroteHeader && w.beforeHeader != nil {
		w.beforeHeader()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *recordingResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *recordingResponseWriter) note(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.status = status
	if w.onHeader != nil {
		w.onHeader(status, time.Now())
	}
}
