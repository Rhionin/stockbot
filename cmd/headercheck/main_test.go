package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/server"
)

// securityHeaders is written out so that a header dropped from the server
// fails here instead of silently leaving the check.
var securityHeaders = []string{
	"Content-Security-Policy",
	"Permissions-Policy",
	"Referrer-Policy",
	"Strict-Transport-Security",
	"X-Content-Type-Options",
	"X-Frame-Options",
}

// tamper changes the headers the real middleware set, just before they are sent.
type tamper struct {
	http.ResponseWriter
	change func(http.Header)
}

func (w tamper) WriteHeader(status int) {
	w.change(w.Header())
	w.ResponseWriter.WriteHeader(status)
}

func site(t *testing.T, status int, change func(http.Header)) string {
	t.Helper()
	app := server.PublicHeaderMiddleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
	}))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		app.ServeHTTP(tamper{w, change}, r)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func unchanged(http.Header) {}

func checkSite(url string) (int, string) {
	var stdout, stderr strings.Builder
	code := run([]string{url}, &stdout, &stderr)
	return code, stderr.String()
}

func TestASiteWithEveryHeaderPasses(t *testing.T) {
	if code, out := checkSite(site(t, http.StatusOK, unchanged) + "/"); code != 0 {
		t.Fatalf("exit %d: %s", code, out)
	}
}

func TestEachRemovedHeaderFailsAndIsNamed(t *testing.T) {
	for _, name := range append([]string{"Cache-Control"}, securityHeaders...) {
		t.Run(name, func(t *testing.T) {
			code, out := checkSite(site(t, http.StatusOK, func(h http.Header) { h.Del(name) }))
			if code != 1 || !strings.Contains(out, name+" is missing") {
				t.Fatalf("exit %d: %s", code, out)
			}
		})
	}
}

func TestChangedValues(t *testing.T) {
	csp := server.PublicHeaders("/").Get("Content-Security-Policy")
	cases := []struct {
		name   string
		header string
		values []string
		passes bool
	}{
		{"weakened CSP", "Content-Security-Policy", []string{strings.Replace(csp, "script-src 'self'", "script-src 'self' 'unsafe-inline'", 1)}, false},
		{"second CSP value", "Content-Security-Policy", []string{csp, "default-src *"}, false},
		{"framing allowed", "X-Frame-Options", []string{"SAMEORIGIN"}, false},
		{"shortened HSTS", "Strict-Transport-Security", []string{"max-age=300; includeSubDomains"}, false},
		{"HSTS without subdomains", "Strict-Transport-Security", []string{"max-age=31536000"}, false},
		{"HSTS without max-age", "Strict-Transport-Security", []string{"includeSubDomains"}, false},
		{"HSTS twice", "Strict-Transport-Security", []string{"max-age=31536000; includeSubDomains", "max-age=0"}, false},
		{"longer HSTS with preload", "Strict-Transport-Security", []string{"max-age=63072000; includeSubDomains; preload"}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, out := checkSite(site(t, http.StatusOK, func(h http.Header) { h[c.header] = c.values }))
			if c.passes {
				if code != 0 {
					t.Fatalf("exit %d: %s", code, out)
				}
				return
			}
			if code != 1 || !strings.Contains(out, c.header+" differs") {
				t.Fatalf("exit %d: %s", code, out)
			}
		})
	}
}

func TestServerErrorFails(t *testing.T) {
	code, out := checkSite(site(t, http.StatusInternalServerError, unchanged))
	if code != 1 || !strings.Contains(out, "status 500") {
		t.Fatalf("exit %d: %s", code, out)
	}
}

func TestUnreachableSiteFails(t *testing.T) {
	srv := httptest.NewServer(server.PublicHeaderMiddleware(http.NotFoundHandler()))
	srv.Close()
	code, out := checkSite(srv.URL)
	if code != 1 || !strings.Contains(out, "request failed") {
		t.Fatalf("exit %d: %s", code, out)
	}
}

func TestRedirects(t *testing.T) {
	good := site(t, http.StatusOK, unchanged)
	elsewhere := httptest.NewServer(http.RedirectHandler(good, http.StatusFound))
	t.Cleanup(elsewhere.Close)
	code, out := checkSite(elsewhere.URL)
	if code != 1 || !strings.Contains(out, "another host") {
		t.Fatalf("another host: exit %d: %s", code, out)
	}

	sameHost := httptest.NewServer(server.PublicHeaderMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery == "" {
			http.Redirect(w, r, r.URL.Path+"?moved", http.StatusFound)
		}
	})))
	t.Cleanup(sameHost.Close)
	if code, out := checkSite(sameHost.URL); code != 0 {
		t.Fatalf("same host: exit %d: %s", code, out)
	}
}

func TestBadArgumentsAreRefused(t *testing.T) {
	for _, args := range [][]string{nil, {"stockbot.rhionin.com"}, {"ftp://stockbot.rhionin.com"}} {
		var stdout, stderr strings.Builder
		if code := run(args, &stdout, &stderr); code != 2 {
			t.Errorf("%q: exit %d, want 2", args, code)
		}
	}
}
