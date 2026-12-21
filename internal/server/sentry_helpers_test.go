package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
	"github.com/go-json-experiment/json"
)

const fakeSentryDSN = "https://key@o1.ingest.example/123"

type recordTransport struct {
	mu     sync.Mutex
	events []*sentry.Event
	flush  time.Duration
}

func (t *recordTransport) Flush(timeout time.Duration) bool {
	t.mu.Lock()
	t.flush = timeout
	t.mu.Unlock()
	return true
}

func (t *recordTransport) Close() {}

func (t *recordTransport) snapshot() []*sentry.Event {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]*sentry.Event, len(t.events))
	copy(out, t.events)
	return out
}

func (t *recordTransport) errors() []*sentry.Event {
	var out []*sentry.Event
	for _, event := range t.snapshot() {
		if event.Type != "transaction" {
			out = append(out, event)
		}
	}
	return out
}

func (t *recordTransport) FlushWithContext(ctx context.Context) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if deadline, ok := ctx.Deadline(); ok {
		t.flush = time.Until(deadline)
	}
	return true
}

func (t *recordTransport) Configure(sentry.ClientOptions) {}

func (t *recordTransport) SendEvent(event *sentry.Event) {
	t.mu.Lock()
	t.events = append(t.events, event)
	t.mu.Unlock()
}

func useSentryTransport(t *testing.T, tr sentry.Transport) {
	t.Helper()
	t.Cleanup(sentryproxy.UseTestTransport(tr))
}

func assertNoHouseholdText(t *testing.T, event *sentry.Event) {
	t.Helper()
	var parts []string
	parts = append(parts, event.Message)
	for _, ex := range event.Exception {
		parts = append(parts, ex.Value, ex.Type)
		if ex.Mechanism != nil {
			parts = append(parts, ex.Mechanism.Description)
		}
	}
	if event.Request != nil {
		parts = append(parts, event.Request.URL, event.Request.QueryString, event.Request.Data, event.Request.Cookies)
		for name, value := range event.Request.Headers {
			parts = append(parts, name, value)
		}
	}
	for key, value := range event.Tags {
		parts = append(parts, key, value)
	}
	parts = append(parts, event.User.Email, event.User.Username, event.User.Name)
	for _, crumb := range event.Breadcrumbs {
		if crumb == nil {
			continue
		}
		parts = append(parts, crumb.Message)
		for key, value := range crumb.Data {
			parts = append(parts, key, fmt.Sprint(value))
		}
	}
	body := strings.Join(parts, "\n")
	for _, secret := range []string{"Oat Milk", "query-secret", "cookie-secret", "auth-secret", "header-token", "header-secret", "ada@example.com"} {
		if strings.Contains(body, secret) {
			t.Fatalf("event still contains %q: %s", secret, body)
		}
	}
}

const sentryEnvelopeMediaType = "application/x-sentry-envelope"

func rewriteHost(raw string) http.RoundTripper {
	dest, err := url.Parse(raw)
	if err != nil {
		panic(err)
	}
	return hostRewrite{dest: dest}
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type wireSink struct {
	mu    sync.Mutex
	raw   []string
	items []wireItem
	paths []string
}

func (s *wireSink) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body io.Reader = r.Body
	if r.Header.Get("Content-Encoding") == "gzip" {
		zr, err := gzip.NewReader(r.Body)
		if err == nil {
			body = zr
		}
	}
	b, _ := io.ReadAll(body)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.paths = append(s.paths, r.URL.Path)
	s.raw = append(s.raw, string(b))
	lines := bytes.Split(b, []byte("\n"))
	for i := 1; i+1 < len(lines); i += 2 {
		var h, p map[string]any
		_ = json.Unmarshal(lines[i], &h)
		if err := json.Unmarshal(lines[i+1], &p); err != nil {
			continue
		}
		s.items = append(s.items, wireItem{Header: h, Payload: p, Raw: string(lines[i+1])})
	}
	w.WriteHeader(200)
	_, _ = w.Write([]byte(`{"id":"x"}`))
}

func okTransport() *http.Client {
	return &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusNoContent,
			Body:       io.NopCloser(strings.NewReader("")),
			Header:     make(http.Header),
		}, nil
	})}
}

func envelope(dsn string) string {
	return `{"event_id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","dsn":"` + dsn + `","sent_at":"2026-01-01T00:00:00.000Z"}` + "\n" + `{"type":"event"}` + "\n" + `{"message":"Oat Milk"}` + "\n"
}

type hostRewrite struct {
	dest *url.URL
}

func (h hostRewrite) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.URL.Scheme = h.dest.Scheme
	clone.URL.Host = h.dest.Host
	clone.Host = h.dest.Host
	return http.DefaultTransport.RoundTrip(clone)
}

type wireItem struct {
	Header  map[string]any
	Payload map[string]any
	Raw     string
}
