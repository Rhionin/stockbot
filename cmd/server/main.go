package main

import (
	"context"
	"database/sql"
	"fmt"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/kroger"
	"github.com/Rhionin/stockbot/internal/config"
	"github.com/Rhionin/stockbot/internal/events"
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/push"
	"github.com/Rhionin/stockbot/internal/restock"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/scanlistener"
	"github.com/Rhionin/stockbot/internal/server"
	"github.com/Rhionin/stockbot/internal/telemetry"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// loadCartRegistry reads Kroger's environment and any credentials saved from
// the Pantry UI. A saved row overrides the environment until it is cleared.
// Missing credentials register Kroger as not configured so the shopping list
// can say so; they do not stop the process.
func loadCartRegistry(db *sql.DB) (*cart.Registry, *cart.Ledger, server.ProviderEnv) {
	registry := cart.NewRegistry()
	ledger := cart.NewLedger(db)

	cfg := config.FromProcess().Kroger
	disabled := cfg.Disabled
	clientID, clientSecret, redirectURI := cfg.ClientID, cfg.ClientSecret, cfg.RedirectURI
	if disabled {
		log.Println("Kroger provider disabled via DISABLE_KROGER")
	}

	configured := !disabled && clientID != "" && clientSecret != "" && redirectURI != ""
	envCreds := server.ProviderEnv{
		ClientID:     clientID,
		ClientSecret: clientSecret,
		RedirectURI:  redirectURI,
		Disabled:     disabled,
		Modality:     cfg.Modality,
	}
	modality := cfg.Modality

	var adapter *kroger.Adapter
	if configured {
		created, err := kroger.New(clientID, clientSecret, redirectURI, modality)
		if err != nil {
			log.Printf("failed to create Kroger adapter: %v", err)
			configured = false
			adapter = kroger.NewUnconfigured()
		} else {
			adapter = created
		}
	} else {
		adapter = kroger.NewUnconfigured()
	}

	opts := []cart.RegisterOption{
		cart.WithBatchSize(cfg.BatchSize),
	}
	if err := registry.Register(adapter, opts...); err != nil {
		log.Printf("failed to register Kroger: %v", err)
	}
	if !configured && !disabled {
		log.Println("Kroger provider registered without deploy-time app credentials; households configure their own store app in settings")
	} else if configured && !disabled {
		log.Println("Kroger deploy-time app credentials loaded")
	}
	return registry, ledger, envCreds
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "admin" {
		if err := runAdmin(os.Args[2:]); err != nil {
			log.Printf("admin: %s", err.Error())
			os.Exit(1)
		}
		return
	}
	stop := make(chan struct{})
	sigs := make(chan os.Signal, 1)
	signal.Notify(sigs, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigs
		close(stop)
	}()
	if err := start(stop); err != nil {
		log.Fatal(err)
	}
}

// start opens the pantry, binds the listeners, and serves until stop is
// closed. Errors name the startup step so the process log stays the same
// when main exits.
func start(stop <-chan struct{}) error {
	cfg := config.FromProcess()
	for _, note := range cfg.Warnings {
		log.Print(note)
	}
	site, err := app.LoadRuntimeConfig(cfg.Getenv)
	if err != nil {
		return fmt.Errorf("config: %w", err)
	}
	if site.AppBaseURL == "" {
		log.Printf("site: %s", site.AppName)
	} else {
		log.Printf("site: %s at %s", site.AppName, site.AppBaseURL)
	}

	sqlDB, readDB, err := app.OpenPantryN(cfg.DBPath, cfg.ReadConns)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer sqlDB.Close()
	defer readDB.Close()

	// Bind before migrations. /health is 503 with status migrating until the
	// real handler is installed, and /api/build is already this binary.
	// ReadHeaderTimeout closes a connection that never sends headers.
	// WriteTimeout is left unset so a live /api/events stream is not cut off.
	gate := newBootGate()
	streams := server.NewStreamShutdown()
	// Shutdown does not cancel request contexts. Register ends SSE handlers
	// so a live /api/events tab does not hold the process for the whole budget.
	listeners, err := openListeners(site.Listeners(), gate, streams.Register)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}

	if err := app.RunMigrations(sqlDB); err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}
	log.Println("migrations applied")
	directory := auth.NewService(sqlDB, cfg.SetupDir)
	if err := directory.Boot(context.Background()); err != nil {
		log.Printf("setup code: %s", err.Error())
	}
	if _, err := product.BackfillNetSizes(context.Background(), sqlDB); err != nil {
		return fmt.Errorf("backfill product sizes: %w", err)
	}
	primary, err := auth.PrimaryScope(context.Background(), sqlDB)
	if err != nil {
		return fmt.Errorf("household: %w", err)
	}
	if err := group.NewGroups(sqlDB).Seed(context.Background(), primary); err != nil {
		return fmt.Errorf("seed group suggestions: %w", err)
	}

	catalog := product.NewCatalog(sqlDB)
	externalLookupEnabled := !cfg.ExternalLookupDisabled
	var upstream product.UpstreamDatabases = product.NewExternalLookup(product.DefaultProductOpenerClients())
	if !externalLookupEnabled {
		upstream = disabledExternalLookup{}
	}
	restockTargets := restock.NewTargets(sqlDB)
	refresher := &product.Refresher{
		Catalog:               catalog,
		Upstream:              upstream,
		TTL:                   cfg.ProductCacheTTL,
		ExternalLookupEnabled: externalLookupEnabled,
		Tags:                  restockTargets,
	}
	lookupService := &product.LookupService{
		Catalog:   catalog,
		Upstream:  upstream,
		Refresher: refresher,
		MissTTL:   cfg.ProductMissTTL,
		Tags:      restockTargets,
	}

	// One Broadcaster shared by the HTTP handlers and the headless listener, so
	// a mode change from either capture path reaches the same GET /api/events
	// subscribers.
	broadcaster := events.NewBroadcaster()

	// Load cart registry and register Kroger adapter if configured.
	registry, ledger, providerEnv := loadCartRegistry(sqlDB)

	hosting := server.HostingFromEnv(cfg.Getenv)
	listener, listenerOK := loadLocalScanListener(hosting)
	if listenerOK {
		device, err := auth.DirectScanner(context.Background(), sqlDB)
		if err != nil {
			log.Printf("scan listener: %s", err.Error())
			listenerOK = false
		} else {
			listener.Scope = device.Scope
			listener.DeviceID = device.ID
		}
	}

	wireDirectScanner(directory, listener, listenerOK)

	// One mode for the HTTP switch and the headless listener. It publishes
	// scanner_mode, including the idle return to scan-out, and keeps the
	// health status on the same direction the next scan will use.
	scannerMode := server.NewScannerMode(func(d scan.ScanDirection) {
		if listenerOK && listener.Scope.HouseholdID() != "" {
			broadcaster.PublishScannerModeFor(listener.Scope.HouseholdID(), d)
		} else {
			broadcaster.PublishScannerModeEvent(d)
		}
		if listenerOK {
			listener.SetStatusMode(d)
		}
	})

	// Sharing stays local until an account is configured. The in-app switch
	// still defaults off, so credentials alone never send a product.
	contributor := product.NewContributorFromEnv(cfg.Getenv)
	if contributor.Configured() {
		log.Println("product contribution: signed in to Product Opener; products are sent only when someone opts in")
	} else {
		log.Println("product contribution: not signed in; opted-in products stay in this pantry")
	}

	sentrySettings := sentryproxy.LoadSettings(cfg.Getenv)
	if err := sentryproxy.Init(sentrySettings); err != nil || sentrySettings.DSN == "" {
		log.Print("sentry: error reporting is off")
	} else {
		log.Print("sentry: error reporting is on")
	}

	backupStatus := &telemetry.BackupStatus{}
	pushCfg := loadPushConfig()
	pushCfg.AppName = site.AppName
	opts := []server.Option{
		server.WithHosting(hosting),
		server.WithBroadcaster(broadcaster),
		server.WithSentryTunnel(sentrySettings.TunnelConfig()),
		server.WithSentryBrowser(server.BrowserConfigFor(sentrySettings)),
		server.WithStreamShutdown(streams),
		server.WithScannerConfig(server.ScannerConfig{
			StockInBarcode:  cfg.StockInBarcode,
			StockOutBarcode: cfg.StockOutBarcode,
		}),
		server.WithCartRegistry(registry, ledger),
		server.WithProviderEnv(providerEnv),
		server.WithRetailerDeals(cfg.RetailerAPIKey, cfg.RetailerAPIURL),
		server.WithContributor(contributor),
		server.WithScannerMode(scannerMode),
		server.WithDeployHook(cfg.DeployHookSecret, cfg.DeployTriggerPath),
		server.WithSyncToken(cfg.SyncToken),
		server.WithPush(pushCfg),
		server.WithBackupStatus(backupStatus),
	}
	logSignedEndpoints(cfg.DeployHookSecret, cfg.SyncToken)
	if listenerOK {
		opts = append(opts, server.WithScannerStatus(listener.Status))
	}
	opts = append(opts, server.WithReadDB(readDB), server.WithAccounts(directory, site))
	handler, scanQueue := server.NewHandler(catalog, lookupService, refresher, sqlDB, opts...)
	directory.SetBarcodeLookup(func(ctx context.Context, householdID, scanID, barcode string) {
		scope, err := tenant.New(householdID)
		if err != nil {
			return
		}
		go func() {
			_, _ = lookupService.Lookup(context.Background(), scope, barcode)
		}()
	})
	sweepCtx, sweepCancel := context.WithCancel(context.Background())
	go func() {
		<-stop
		sweepCancel()
	}()
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		directory.RunSweeper(sweepCtx, ticker.C)
	}()
	startNightlyBackup(sweepCtx, cfg.Getenv, cfg.DBPath, backupStatus)
	go directory.RunPurge(sweepCtx, 24*time.Hour)
	go cart.NewResultRecorder(sqlDB).RunSendResultRetention(sweepCtx, 24*time.Hour)
	gate.use(handler)

	if listenerOK && hosting.ReadOnly {
		log.Print("read-only: the USB scan listener is paused")
	} else if listenerOK {
		listener.Queue = scanQueue
		listener.LookupService = lookupService
		listener.Mode = scannerMode
		listener.ProcessingPublisher = broadcaster
		go listener.Run(sweepCtx)
	}

	if err := runHTTPServers(listeners.servers, listeners.serveErr, stop, sentryproxy.Flush); err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	return nil
}

// shutdownTimeout is how long Shutdown waits for handlers to return. SSE
// streams are ended by RegisterOnShutdown; anything still open after this is
// closed outright so the process can exit.
var shutdownTimeout = 5 * time.Second

// shutdownHTTP is srv.Shutdown. Tests replace it to observe when it returns.
var shutdownHTTP = func(srv *http.Server, ctx context.Context) error {
	return srv.Shutdown(ctx)
}

// runHTTPServer waits until stop is closed or the listener's Serve returns,
// then flushes error reports. main has already bound the port and started
// Serve, so this does not listen again. A closed stop shuts that listener down.
// Flush runs only after Shutdown has returned.
func runHTTPServer(srv *http.Server, serveErr <-chan error, stop <-chan struct{}, flush func()) error {
	return runHTTPServers([]*http.Server{srv}, serveErr, stop, flush)
}

// loadPushConfig reads the VAPID pair setup stores in the environment.
// Missing or unusable keys leave background alerts off. An open tab still
// notifies itself.
func loadPushConfig() push.Config {
	env := config.FromProcess()
	cfg := push.ConfigFromEnv(env.Getenv)
	switch {
	case cfg.Configured():
		log.Println("scan alerts: web push is on")
	case env.VAPIDPublicKey != "" || env.VAPIDPrivateKey != "":
		log.Println("scan alerts: VAPID keys are set but not usable; background alerts are off")
	default:
		log.Println("scan alerts: web push is off until VAPID keys are set")
	}
	switch {
	case cfg.FCM != nil:
		log.Println("scan alerts: Android app push (FCM) is on")
	case env.FCMServiceKey != "":
		log.Println("scan alerts: FCM_SERVICE_ACCOUNT_B64 is set but not usable; Android app alerts are off")
	default:
		log.Println("scan alerts: Android app push (FCM) is off until FCM_SERVICE_ACCOUNT_B64 is set")
	}
	return cfg
}

type disabledExternalLookup struct{}

func (disabledExternalLookup) Lookup(context.Context, string) product.FanOutResult {
	return product.FanOutResult{Outcome: product.FanOutUnresolved}
}

func (disabledExternalLookup) LookupIn(context.Context, product.ExternalSource, string) (*product.ProductSummary, error) {
	return nil, product.ErrProductNotFound
}

// wireDirectScanner makes the direct device show up only while this server's
// own listener is actually connected to a scanner.
func wireDirectScanner(directory *auth.Service, listener *scanlistener.ScanListener, ok bool) {
	if !ok || listener == nil {
		directory.SetDirectScanner(nil)
		return
	}
	directory.SetDirectScanner(func() bool { return listener.Status().Connected })
}

// loadScanListenerConfig is deprecated; use loadScanListenerConfigWithSource.
func loadScanListenerConfig() (*scanlistener.ScanListener, bool) {
	env := config.FromProcess()
	stockIn, stockOut := env.StockInBarcode, env.StockOutBarcode
	if stockIn == stockOut {
		log.Printf("scan listener: STOCK_IN_CONTROL_BARCODE and STOCK_OUT_CONTROL_BARCODE must differ, not starting scan listener")
		return nil, false
	}

	return &scanlistener.ScanListener{
		StockInBarcode:  stockIn,
		StockOutBarcode: stockOut,
	}, true
}

// loadLocalScanListener is loadScanListenerConfigWithSource, except on Fly:
// a Fly machine has no USB scanner (scans arrive over HTTPS from the hub and
// devices), so a device listener there would poll a path that never appears.
// SCAN_INPUT=stdin still starts on Fly.
func loadLocalScanListener(hosting server.Hosting) (*scanlistener.ScanListener, bool) {
	if hosting.Fly {
		if source, _ := scanlistener.ParseSource(config.FromProcess().ScanInput); source != scanlistener.SourceStdin {
			log.Print("scan listener: the local USB scan listener is off on Fly; scans arrive over HTTPS")
			return nil, false
		}
	}
	return loadScanListenerConfigWithSource()
}

// loadScanListenerConfigWithSource reads the ScanListener's env-configurable
// settings and returns a listener with Source, DevicePath, and ScanInputSource
// configured, ready to have its Queue, LookupService, and ModePublisher assigned.
// It returns ok=false when the stock-in and stock-out control barcodes are
// identical, when the source is unrecognized, or when SCAN_INPUT has an
// invalid value. Default source is "device"; default device path is "/dev/input/pantry-scanner".
func loadScanListenerConfigWithSource() (*scanlistener.ScanListener, bool) {
	source, ok := scanlistener.ParseSource(config.FromProcess().ScanInput)
	if !ok {
		log.Printf("scan listener: invalid SCAN_INPUT value, defaulting to device")
	}
	if source == scanlistener.SourceStdin {
		log.Printf("scan listener: reading scans from standard input (SCAN_INPUT=stdin)")
	}

	env := config.FromProcess()
	stockIn, stockOut := env.StockInBarcode, env.StockOutBarcode
	if stockIn == stockOut {
		log.Printf("scan listener: STOCK_IN_CONTROL_BARCODE and STOCK_OUT_CONTROL_BARCODE must differ, not starting scan listener")
		return nil, false
	}

	listener := scanlistener.New()
	listener.Source = source
	listener.StockInBarcode = stockIn
	listener.StockOutBarcode = stockOut
	listener.DevicePath = env.ScannerDevice

	log.Printf("scan listener: configured with source=%s device=%s", source, listener.DevicePath)

	return listener, true
}

// logSignedEndpoints says at startup which shared-secret endpoints are on.
func logSignedEndpoints(deployHookSecret, syncToken string) {
	if strings.TrimSpace(deployHookSecret) == "" {
		log.Println("deploy hook: DEPLOY_HOOK_SECRET is empty; signed deploys are disabled")
	} else {
		log.Println("deploy hook: signature check enabled")
	}
	if strings.TrimSpace(syncToken) == "" {
		log.Println("grocy sync: PANTRY_SYNC_TOKEN is empty; the sync snapshot is off")
	} else {
		log.Println("grocy sync: read-only snapshot is enabled")
	}
}
