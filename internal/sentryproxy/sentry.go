package sentryproxy

import (
	"context"
	"database/sql"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/buildinfo"
	"github.com/getsentry/sentry-go"
	sentryhttp "github.com/getsentry/sentry-go/http"
)

const sentryFlushTimeout = 2 * time.Second

// sentryTracesSampleRate is the fraction of ordinary requests traced.
// The Pi is a small host, and /health and the event stream are not traced.
// Tests set this to 1 and restore it.
var sentryTracesSampleRate = 1.0

// sentryEnabled is set only after Init accepts a DSN. An empty DSN
// leaves the SDK uninitialized so the process makes no Sentry calls.
var sentryEnabled atomic.Bool

// sentryTestTransport replaces the network transport in tests.
var sentryTestTransport sentry.Transport

// UseTestTransport replaces the network transport until the returned restore
// runs, which also turns reporting off and resets the SDK.
func UseTestTransport(tr sentry.Transport) (restore func()) {
	prev := sentryTestTransport
	sentryTestTransport = tr
	return func() {
		sentryTestTransport = prev
		sentryEnabled.Store(false)
		_ = sentry.Init(sentry.ClientOptions{})
	}
}

// UseTracesSampleRate sets the fraction of requests traced until the returned
// restore runs. Init overrides it only when settings carry their own rate.
func UseTracesSampleRate(rate float64) (restore func()) {
	prev := sentryTracesSampleRate
	sentryTracesSampleRate = rate
	return func() { sentryTracesSampleRate = prev }
}

// Enabled reports whether Init accepted a DSN.
func Enabled() bool { return sentryEnabled.Load() }

// Settings is the process-wide error reporting configuration.
// An empty DSN leaves both the SDK and the browser tunnel off.
type Settings struct {
	DSN         string
	Environment string
	IngestHost  string
	ProjectIDs  map[string]struct{}
	PublicKeys  map[string]struct{}
	// Rejected is true when SENTRY_DSN was set but could not be parsed.
	// The value itself is never kept.
	Rejected bool
	// BrowserDSN is what the page uses; SENTRY_BROWSER_DSN, else DSN.
	BrowserDSN string
	// BrowserTracesSampleRate is the page's trace rate.
	BrowserTracesSampleRate float64
	// TracesSampleRate is the server's rate for requests with no parent.
	TracesSampleRate float64
	rateSet          bool
}

// LoadSettings reads Sentry configuration from the environment.
// A missing or unusable DSN returns a zero setting so callers stay quiet
// and make no network calls.
func LoadSettings(getenv func(string) string) Settings {
	if getenv == nil {
		getenv = func(string) string { return "" }
	}
	rawDSN := strings.TrimSpace(getenv("SENTRY_DSN"))
	settings := Settings{
		Environment: strings.TrimSpace(getenv("SENTRY_ENVIRONMENT")),
		ProjectIDs:  parseProjectIDs(getenv("SENTRY_TUNNEL_PROJECT_IDS")),
		PublicKeys:  parsePublicKeys(getenv("SENTRY_TUNNEL_PUBLIC_KEYS")),
	}
	development := strings.EqualFold(settings.Environment, "development")
	settings.rateSet = true
	settings.TracesSampleRate = parseRate(getenv("SENTRY_TRACES_SAMPLE_RATE"), defaultRate(development, 1))
	settings.BrowserTracesSampleRate = parseRate(getenv("SENTRY_BROWSER_TRACES_SAMPLE_RATE"), defaultRate(development, 1))
	if rawDSN == "" {
		return settings
	}
	host, err := ingestHost(rawDSN)
	if err != nil {
		settings.Rejected = true
		return settings
	}
	settings.DSN = rawDSN
	settings.IngestHost = host
	if settings.Environment == "" {
		settings.Environment = "production"
	}
	settings.BrowserDSN = rawDSN
	if browser := strings.TrimSpace(getenv("SENTRY_BROWSER_DSN")); browser != "" {
		if _, err := ingestHost(browser); err == nil {
			settings.BrowserDSN = browser
		}
	}
	return settings
}

func defaultRate(development bool, production float64) float64 {
	if development {
		return 1
	}
	return production
}

func parseRate(raw string, fallback float64) float64 {
	rate, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || rate < 0 || rate > 1 {
		return fallback
	}
	return rate
}

// TunnelConfig is the browser tunnel derived from the same DSN host.
func (s Settings) TunnelConfig() TunnelConfig {
	return TunnelConfig{
		IngestHost: s.IngestHost,
		ProjectIDs: s.ProjectIDs,
		PublicKeys: s.PublicKeys,
	}
}

// Init configures the SDK from settings. An empty DSN does not call
// the SDK. Release is the commit GET /api/build reports.
func Init(settings Settings) error {
	if settings.DSN == "" {
		sentryEnabled.Store(false)
		return nil
	}
	if settings.rateSet {
		sentryTracesSampleRate = settings.TracesSampleRate
	}
	options := sentry.ClientOptions{
		Dsn:              settings.DSN,
		Environment:      settings.Environment,
		Release:          buildinfo.Commit,
		SendDefaultPII:   false,
		EnableTracing:    true,
		TracesSampleRate: sentryTracesSampleRate,
		TracesSampler:    sentry.TracesSampler(sentryTracesSampler),
		BeforeSend: func(event *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			return scrubSentryEvent(event)
		},
		BeforeSendTransaction: func(event *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			return scrubSentryEvent(event)
		},
		BeforeBreadcrumb: func(crumb *sentry.Breadcrumb, _ *sentry.BreadcrumbHint) *sentry.Breadcrumb {
			return scrubSentryBreadcrumb(crumb)
		},
		// Drop every 404 transaction, including a real route such as
		// GET /api/gone, not only unmatched paths. Set explicitly so a
		// future SDK default cannot start sending that noise from the Pi.
		TraceIgnoreStatusCodes: [][]int{{404}},
		Transport:              sentryTestTransport,
	}
	err := sentry.Init(options)
	if err != nil {
		sentryEnabled.Store(false)
		return err
	}
	sentryEnabled.Store(true)
	return nil
}

// Flush waits up to two seconds for queued events. It does nothing
// when reporting is off.
func Flush() {
	if !sentryEnabled.Load() {
		return
	}
	sentry.Flush(sentryFlushTimeout)
}

// Middleware traces requests and reports panics. It returns next unchanged
// when reporting is off.
func Middleware(next http.Handler) http.Handler {
	if next == nil || !sentryEnabled.Load() {
		return next
	}
	// Middleware between here and the mux clones the request, so the matched
	// pattern is carried back in a holder the inner mux fills in.
	wrapped := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		holder := &PatternHolder{}
		r = r.WithContext(context.WithValue(r.Context(), sentryPatternKey{}, holder))
		defer func() { nameSentryTransaction(r, holder.Get()) }()
		next.ServeHTTP(w, r)
	})
	traced := sentryhttp.New(sentryhttp.Options{Repanic: true}).Handle(wrapped)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		traced.ServeHTTP(w, withSentryTraceFromTraceparent(r))
	})
}

// PatternFrom returns the request carrying the holder RecordRoutePattern
// fills, adding one when Middleware has not.
func PatternFrom(r *http.Request) (*http.Request, *PatternHolder) {
	if holder, ok := r.Context().Value(sentryPatternKey{}).(*PatternHolder); ok {
		return r, holder
	}
	holder := &PatternHolder{}
	return r.WithContext(context.WithValue(r.Context(), sentryPatternKey{}, holder)), holder
}

type sentryPatternKey struct{}

// PatternHolder carries the matched route pattern back out of middleware
// that clones the request.
type PatternHolder struct {
	mu      sync.Mutex
	pattern string
}

func (h *PatternHolder) set(p string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pattern == "" {
		h.pattern = p
	}
}

// Get returns the matched route pattern, or "" when none was recorded.
func (h *PatternHolder) Get() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.pattern
}

// RecordRoutePattern wraps the mux that matches routes so the outer Sentry
// middleware can name the transaction by route template.
func RecordRoutePattern(mux http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if holder, ok := r.Context().Value(sentryPatternKey{}).(*PatternHolder); ok && r.Pattern != "" {
				holder.set(r.Pattern)
			}
		}()
		mux.ServeHTTP(w, r)
	})
}

// withSentryTraceFromTraceparent lets sentryhttp continue a W3C trace: it only
// reads sentry-trace, so a traceparent alone is translated into one.
func withSentryTraceFromTraceparent(r *http.Request) *http.Request {
	if r.Header.Get(sentry.SentryTraceHeader) != "" {
		return r
	}
	parts := strings.Split(strings.TrimSpace(r.Header.Get(sentry.TraceparentHeader)), "-")
	if len(parts) < 4 || len(parts[1]) != 32 || len(parts[2]) != 16 || len(parts[3]) != 2 {
		return r
	}
	flags, err := strconv.ParseUint(parts[3], 16, 8)
	if err != nil {
		return r
	}
	sampled := "0"
	if flags&1 == 1 {
		sampled = "1"
	}
	clone := r.Clone(r.Context())
	clone.Header.Set(sentry.SentryTraceHeader, parts[1]+"-"+parts[2]+"-"+sampled)
	return clone
}

func nameSentryTransaction(r *http.Request, matched string) {
	if r == nil {
		return
	}
	span := sentry.SpanFromContext(r.Context())
	if span == nil {
		return
	}
	pattern := matched
	if pattern == "" {
		pattern = r.Pattern
	}
	if pattern == "" {
		span.Name = r.Method + " <unmatched>"
		span.Source = sentry.SourceCustom
		return
	}
	name := pattern
	if !strings.Contains(name, " ") {
		name = r.Method + " " + name
	}
	span.Name = name
	span.Source = sentry.SourceRoute
}

func sentryTracesSampler(ctx sentry.SamplingContext) float64 {
	if ctx.Span == nil || traceExcluded(ctx.Span.Name) {
		return 0
	}
	switch ctx.ParentSampled {
	case sentry.SampledTrue:
		return 1
	case sentry.SampledFalse:
		return 0
	}
	return sentryTracesSampleRate
}

func traceExcluded(name string) bool {
	path := strings.TrimSpace(name)
	for {
		method, rest, ok := strings.Cut(path, " ")
		if !ok || !isHTTPMethod(method) {
			break
		}
		path = strings.TrimSpace(rest)
	}
	path = strings.TrimSuffix(path, "/")
	return path == "/health" || path == "/api/events"
}

func isHTTPMethod(s string) bool {
	switch s {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions:
		return true
	default:
		return false
	}
}

func ingestHost(dsn string) (string, error) {
	u, err := url.Parse(dsn)
	if err != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User == nil {
		return "", errInvalidEnvelope
	}
	return strings.ToLower(u.Hostname()), nil
}

func parseProjectIDs(raw string) map[string]struct{} {
	out := make(map[string]struct{})
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if projectIDPattern.MatchString(part) {
			out[part] = struct{}{}
		}
	}
	return out
}

func parsePublicKeys(raw string) map[string]struct{} {
	out := make(map[string]struct{})
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part != "" {
			out[part] = struct{}{}
		}
	}
	return out
}

// WithPoolWait adds a db.pool.wait span to a traced request when a connection
// pool made callers wait while it ran. database/sql counts the wait per pool,
// not per request, so the span is the pool's wait over the request's lifetime;
// it is only added for pools this request ran a statement on, so routes that
// never touch the database show none.
func WithPoolWait(pools map[string]*sql.DB, next http.Handler) http.Handler {
	if next == nil || !sentryEnabled.Load() {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		parent := sentry.SpanFromContext(r.Context())
		if parent == nil {
			next.ServeHTTP(w, r)
			return
		}
		ctx, usage := app.WithPoolUsage(r.Context())
		r = r.WithContext(ctx)
		before := make(map[string]sql.DBStats, len(pools))
		for name, db := range pools {
			if db != nil {
				before[name] = db.Stats()
			}
		}
		defer func() {
			for name, db := range pools {
				if db == nil || !usage.Used(name) {
					continue
				}
				waited := db.Stats().WaitDuration - before[name].WaitDuration
				if waited <= 0 {
					continue
				}
				span := parent.StartChild("db.pool.wait", sentry.WithDescription(name+" pool"))
				span.StartTime = time.Now().Add(-waited)
				span.SetData("db.pool", name)
				span.SetData("db.pool.wait_ms", float64(waited)/float64(time.Millisecond))
				span.Finish()
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// ReportInfo sends text as one info-level message. It does nothing when
// reporting is off. The scrubber keeps messages that start with an
// allowed prefix; text must carry no household data.
func ReportInfo(text string) {
	if !sentryEnabled.Load() {
		return
	}
	sentry.WithScope(func(scope *sentry.Scope) {
		scope.SetLevel(sentry.LevelInfo)
		sentry.CaptureMessage(text)
	})
}
