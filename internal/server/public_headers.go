package server

import (
	"net/http"
	"net/url"
)

// PublicHeaderMiddleware wraps next in the header-setting middleware that the
// public HTTPS site (Fly behind Cloudflare) runs.
func PublicHeaderMiddleware(next http.Handler) http.Handler {
	return Hosting{Fly: true}.wrap(secureHeaders(next))
}

// PublicHeaders returns the security headers the public HTTPS site must send
// for path. It runs the real middleware, so cmd/headercheck cannot drift from
// what the server sets.
func PublicHeaders(path string) http.Header {
	sink := headerSink{}
	handler := PublicHeaderMiddleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	handler.ServeHTTP(sink, &http.Request{Method: http.MethodGet, URL: &url.URL{Path: path}, Header: http.Header{}})
	return http.Header(sink)
}

// headerSink is a ResponseWriter that keeps only the headers.
type headerSink http.Header

func (s headerSink) Header() http.Header         { return http.Header(s) }
func (s headerSink) Write(b []byte) (int, error) { return len(b), nil }
func (s headerSink) WriteHeader(int)             {}
