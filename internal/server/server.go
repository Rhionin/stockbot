// Package server provides HTTP server configuration and route registration.
package server

import (
	"context"
	"database/sql"
	"errors"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/Rhionin/stockbot/internal/telemetry"
	"net/http"
	"strings"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/brand"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/events"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/push"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/scanlistener"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
	"github.com/Rhionin/stockbot/internal/webui"
)

// defaultStockInBarcode and defaultStockOutBarcode mirror the headless
// listener's env defaults (STOCK_IN_CONTROL_BARCODE / STOCK_OUT_CONTROL_BARCODE
// in cmd/server/main.go), so GET /api/scanner/config reports usable values even
// when NewHandler is called without WithScannerConfig.
const (
	defaultStockInBarcode  = "STOCK_IN"
	defaultStockOutBarcode = "STOCK_OUT"
)

// config holds the optional configuration for NewHandler.
type config struct {
	tripPlanner      trip.BoundaryPlanner
	broadcaster      *events.Broadcaster
	statusFn         func() scanlistener.Status
	scannerConfig    ScannerConfig
	registry         *cart.Registry
	ledger           *cart.Ledger
	providerEnv      ProviderEnv
	retailer         shopping.RetailerDealConfig
	contributor      product.UpstreamContributor
	scannerMode      *scannerMode
	deployHookSecret string
	deployHookPath   string
	syncToken        string
	readDB           *sql.DB
	listCoalescer    *shopping.ListCoalescer
	push             push.Config
	sentryTunnel     sentryproxy.TunnelConfig
	sentryBrowser    SentryBrowserConfig
	streamShutdown   *StreamShutdown
	accountsSvc      *auth.Service
	site             app.RuntimeConfig
	gate             *accounts
	hosting          Hosting
	backupStatus     *telemetry.BackupStatus
}

// Option is a functional option for NewHandler.
type Option func(*config)

// WithBackupStatus makes /api/telemetry report the nightly backup outcome.
func WithBackupStatus(b *telemetry.BackupStatus) Option {
	return func(c *config) { c.backupStatus = b }
}

// WithCartRegistry supplies the grocery-provider registry and fulfillment
// ledger that back the provider and provisioning endpoints. When unset, the
// cart endpoints wire an empty registry and no-op provisioner, so the default
// install exposes no configured provider.
func WithCartRegistry(registry *cart.Registry, ledger *cart.Ledger) Option {
	return func(c *config) {
		c.registry = registry
		c.ledger = ledger
	}
}

// WithProviderEnv supplies deploy-time cart credentials. Saved credentials
// override them until cleared. The secret is never copied into a response.
func WithProviderEnv(env ProviderEnv) Option {
	return func(c *config) {
		c.providerEnv = env
	}
}

// WithBroadcaster supplies an externally owned Broadcaster so the scan
// listener can publish mode changes to the same subscribers the HTTP handlers
// publish to. When unset, NewHandler creates its own, as today.
func WithBroadcaster(b *events.Broadcaster) Option {
	return func(c *config) {
		c.broadcaster = b
	}
}

// WithScannerConfig supplies the reserved control-barcode strings that
// GET /api/scanner/config exposes to the browser, sourced from the same
// env-derived values the headless listener uses. When unset, NewHandler falls
// back to the "STOCK_IN"/"STOCK_OUT" defaults so behavior is unchanged out of
// the box.
func WithScannerConfig(cfg ScannerConfig) Option {
	return func(c *config) {
		c.scannerConfig = cfg
	}
}

// WithRetailerDeals records the store-price gate. An empty API key leaves live
// prices disconnected. Sales noted on the shopping plan stay on the list.
func WithRetailerDeals(apiKey, baseURL string) Option {
	return func(c *config) {
		c.retailer = shopping.RetailerDealConfig{APIKey: apiKey, BaseURL: baseURL}
	}
}

// WithContributor supplies the Product Opener writer used when a person
// explicitly opts in to sharing a product. When unset, sharing is recorded
// locally and no upstream request is made.
func WithContributor(contributor product.UpstreamContributor) Option {
	return func(c *config) {
		c.contributor = contributor
	}
}

// WithScannerMode supplies the process-wide scan direction. The headless
// listener stamps its next barcode with the same value POST /api/scanner/mode
// updates. When unset, NewHandler creates one.
func WithScannerMode(mode *scannerMode) Option {
	return func(c *config) {
		c.scannerMode = mode
	}
}

// WithListCoalescer injects the list coalescer for tests.
func WithListCoalescer(c *shopping.ListCoalescer) Option {
	return func(cfg *config) {
		cfg.listCoalescer = c
	}
}

// WithTripPlanner replaces the trip-boundary planner for tests.
func WithTripPlanner(p trip.BoundaryPlanner) Option {
	return func(c *config) {
		c.tripPlanner = p
	}
}

// WithReadDB uses the WAL read pool for queries that do not write.
// A missing pool keeps those reads on the writer.
func WithReadDB(db *sql.DB) Option {
	return func(c *config) {
		c.readDB = db
	}
}

// WithSyncToken enables GET /api/sync/snapshot for the grocy-sync sidecar.
// An empty token leaves the route looking like it is not there. The token
// cannot call any other route.
func WithSyncToken(token string) Option {
	return func(c *config) {
		c.syncToken = strings.TrimSpace(token)
	}
}

// WithDeployHook enables POST /api/deploy-hook. An empty secret leaves the
// route in place and rejecting requests, so a missing key cannot be used as
// an unsigned deploy. path is the trigger file; empty uses the container default.
func WithDeployHook(secret, path string) Option {
	return func(c *config) {
		c.deployHookSecret = secret
		c.deployHookPath = path
	}
}

// WithStreamShutdown ends GET /api/events when the process stops. main
// registers the same value with http.Server.RegisterOnShutdown.
func WithStreamShutdown(s *StreamShutdown) Option {
	return func(c *config) {
		c.streamShutdown = s
	}
}

// WithSentryTunnel enables POST /api/sentry-tunnel. An empty host or an
// empty project list leaves the route looking like it is not there.
func WithSentryTunnel(cfg sentryproxy.TunnelConfig) Option {
	return func(c *config) {
		c.sentryTunnel = cfg
	}
}

// WithPush supplies the VAPID keys used to send scan alerts when no tab is
// open. An unconfigured value leaves the subscribe route explaining that
// background alerts are not set up, and the open tab still notifies itself.
func WithPush(cfg push.Config) Option {
	return func(c *config) {
		c.push = cfg
	}
}

// WithScannerStatus supplies the scan listener's status for GET /health. When
// unset, the health response omits the scanner object entirely, which is what
// every existing test sees.
func WithScannerStatus(fn func() scanlistener.Status) Option {
	return func(c *config) {
		c.statusFn = fn
	}
}

// NewHandler creates and configures the HTTP handler with all application
// routes. It also returns the scan.Queue it constructs internally, already
// wired to the same Broadcaster the handler's routes publish through, so
// callers with a second entry point into scan mutations (e.g. a headless
// scan listener) can reuse it instead of constructing an independent Queue
// that would silently skip event broadcasting.
func NewHandler(
	catalog *product.Catalog,
	lookupService *product.LookupService,
	refresher *product.Refresher,
	db *sql.DB,
	opts ...Option,
) (http.Handler, *scan.Queue) {
	cfg := &config{}
	for _, opt := range opts {
		opt(cfg)
	}

	// Build the API mux containing all existing routes
	apiMux, scanQueue, reg := newAPIMux(catalog, lookupService, refresher, db, cfg)

	// Create root mux that composes API routes with web UI
	root := http.NewServeMux()
	jsonAPI := sentryproxy.RecordRoutePattern(apiErrors(apiMux))
	rawAPI := sentryproxy.RecordRoutePattern(apiMux)
	root.Handle("/api", jsonAPI)
	root.Handle("/api/", jsonAPI)
	root.Handle("/health", rawAPI)
	root.Handle("/health/", rawAPI)
	// Exact public URLs. Registered before the SPA catch-all so /terms and
	// /privacy are these pages, not the app shell.
	brand.Register(root)
	root.Handle("/", webui.NewHandler())

	var handler http.Handler = root
	var syncToken string
	if cfg != nil {
		syncToken = cfg.syncToken
	}
	readDB := db
	if cfg != nil && cfg.readDB != nil {
		readDB = cfg.readDB
	}
	if cfg != nil && cfg.gate != nil {
		handler = cfg.gate.Middleware(handler)
	} else {
		handler = withPrimaryScope(readDB, handler)
	}
	// After stage-1 auth wiring so a sync token on the wrong route is
	// refused before session checks, while snapshot/event reads set
	// syncAuthKey and bypass the gate above.
	handler = syncGate(syncToken, handler)
	inner := withServerTiming(sentryproxy.Middleware(observeHTTP(reg, secureHeaders(sentryproxy.WithPoolWait(poolsFor(db, readDB), handler)))))
	return cfg.hosting.wrap(inner), scanQueue
}

type deviceProductResolver struct {
	lookup *product.LookupService
}

func (r deviceProductResolver) Lookup(ctx context.Context, scope tenant.Scope, barcode string) (auth.DeviceProductMatch, error) {
	res, err := r.lookup.Lookup(ctx, scope, barcode)
	if errors.Is(err, product.ErrNotLookupable) {
		return auth.DeviceProductMatch{}, nil
	}
	if err != nil {
		return auth.DeviceProductMatch{}, err
	}
	if !res.IsFound() {
		return auth.DeviceProductMatch{}, nil
	}
	return auth.DeviceProductMatch{
		Found:     true,
		ProductID: res.Product.ID,
		Name:      res.Product.Name,
	}, nil
}

func poolsFor(writer, reader *sql.DB) map[string]*sql.DB {
	pools := map[string]*sql.DB{app.PoolWriter: writer}
	if reader != writer {
		pools[app.PoolReader] = reader
	}
	return pools
}
