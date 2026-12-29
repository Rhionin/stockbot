package server

import (
	"net/http"
	"testing"
)

// cmd/headercheck expects PublicHeaders of the live site, so the composed
// handler has to send every one of them unchanged.
func TestHostedHandlerSendsThePublicHeaders(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	for _, path := range []string{"/", "/health"} {
		want := PublicHeaders(path)
		if want.Get("Strict-Transport-Security") == "" || want.Get("Content-Security-Policy") == "" {
			t.Fatalf("%s: public headers lack HSTS or CSP: %v", path, want)
		}
		rec := serve(handler, flyRequest(http.MethodGet, path, "198.51.100.7", nil))
		for name := range want {
			if got := rec.Header().Get(name); got != want.Get(name) {
				t.Errorf("%s: %s = %q, want %q", path, name, got, want.Get(name))
			}
		}
	}
}
