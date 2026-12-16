package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"
)

// withServerTiming tells the browser how long the app spent on each /api/
// response, so a slow request can be split into app time and time outside the
// app. The event stream is left alone: its lifetime is the connection.
func withServerTiming(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/events" {
			next.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(&serverTimingWriter{ResponseWriter: w, start: time.Now()}, r)
	})
}

type serverTimingWriter struct {
	http.ResponseWriter
	start time.Time
	sent  bool
}

func (w *serverTimingWriter) stamp() {
	if w.sent {
		return
	}
	w.sent = true
	ms := float64(time.Since(w.start).Microseconds()) / 1000
	w.Header().Add("Server-Timing", "app;dur="+strconv.FormatFloat(ms, 'f', 1, 64))
}

func (w *serverTimingWriter) WriteHeader(code int) {
	w.stamp()
	w.ResponseWriter.WriteHeader(code)
}

func (w *serverTimingWriter) Write(b []byte) (int, error) {
	w.stamp()
	return w.ResponseWriter.Write(b)
}

func (w *serverTimingWriter) Flush() {
	w.stamp()
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *serverTimingWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}
