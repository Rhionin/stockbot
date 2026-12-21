package server

import "github.com/Rhionin/stockbot/internal/sentryproxy"

// SentryBrowserConfig is what the web page needs to start Sentry. A DSN is
// public by design; an empty one means the page never initialises the SDK.
type SentryBrowserConfig struct {
	DSN              string  `json:"dsn"`
	Environment      string  `json:"environment"`
	TracesSampleRate float64 `json:"tracesSampleRate"`
}

type clientConfigResponse struct {
	Sentry SentryBrowserConfig `json:"sentry"`
}

// BrowserConfigFor is the page's Sentry configuration, preferring
// SENTRY_BROWSER_DSN over SENTRY_DSN.
func BrowserConfigFor(s sentryproxy.Settings) SentryBrowserConfig {
	if s.BrowserDSN == "" {
		return SentryBrowserConfig{}
	}
	return SentryBrowserConfig{
		DSN:              s.BrowserDSN,
		Environment:      s.Environment,
		TracesSampleRate: s.BrowserTracesSampleRate,
	}
}

// WithSentryBrowser sets the Sentry settings GET /api/client-config returns.
func WithSentryBrowser(cfg SentryBrowserConfig) Option {
	return func(c *config) {
		c.sentryBrowser = cfg
	}
}

func clientConfigHandler(cfg SentryBrowserConfig) func(Request[struct{}, struct{}]) (clientConfigResponse, error) {
	return func(Request[struct{}, struct{}]) (clientConfigResponse, error) {
		return clientConfigResponse{Sentry: cfg}, nil
	}
}
