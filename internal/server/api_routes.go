package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"net/http"
	"time"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/appcred"
	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/cart/kroger"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/consumption"
	"github.com/Rhionin/stockbot/internal/deployhook"
	"github.com/Rhionin/stockbot/internal/devicingest"
	"github.com/Rhionin/stockbot/internal/events"
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/history"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/push"
	"github.com/Rhionin/stockbot/internal/restock"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/store"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/telemetry"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/Rhionin/stockbot/internal/trip"
)

// apiDeps holds the services the API routes share. newAPIDeps builds them
// once so each register function only wires handlers for its own feature.
type apiDeps struct {
	cfg           *config
	db            *sql.DB
	readDB        *sql.DB
	catalog       *product.Catalog
	lookupService *product.LookupService
	refresher     *product.Refresher
	contributor   product.UpstreamContributor

	reg         *telemetry.Registry
	broadcaster *events.Broadcaster

	scannerConfig ScannerConfig
	mode          *scannerMode
	modes         *modeBook

	registry        *cart.Registry
	ledger          *cart.Ledger
	connDir         *connection.Directory
	credentialVault *appcred.Vault
	engine          *cart.Engine
	sendResults     *cart.ResultRecorder
	krogerAdapter   *kroger.Adapter
	envFallback     ProviderEnv

	supplySvc      *supply.Service
	scanQueue      *scan.Queue
	pantry         *inventory.Pantry
	groups         *group.Groups
	restockTargets *restock.Targets
	shoppingList   *shopping.Store
	listCoalescer  *shopping.ListCoalescer
	afterCommit    func(context.Context, tenant.Scope, bool, int, []string)
	refreshPlan    func(context.Context) error

	pushSubscriptions *push.Subscriptions
}

// newAPIMux creates the API-only mux with all existing route registrations.
// This extraction allows tests to access the bare API mux for comparison
// while keeping the route definitions in one place.
func newAPIMux(
	catalog *product.Catalog,
	lookupService *product.LookupService,
	refresher *product.Refresher,
	db *sql.DB,
	cfg *config,
) (*http.ServeMux, *scan.Queue, *telemetry.Registry) {
	if cfg == nil {
		cfg = &config{}
	}
	d := newAPIDeps(catalog, lookupService, refresher, db, cfg)
	apiMux := http.NewServeMux()

	registerSystemRoutes(apiMux, d)
	registerScannerRoutes(apiMux, d)
	registerProductRoutes(apiMux, d)
	registerScanRoutes(apiMux, d)
	registerInventoryRoutes(apiMux, d)
	registerHistoryRoutes(apiMux, d)
	registerRestockRoutes(apiMux, d)
	registerGroupRoutes(apiMux, d)
	registerShoppingRoutes(apiMux, d)
	registerStoreRoutes(apiMux, d)
	registerProviderRoutes(apiMux, d)
	registerPushRoutes(apiMux, d)
	wireAccounts(d)
	registerAccounts(apiMux, cfg)
	startPushListener(d)

	return apiMux, d.scanQueue, d.reg
}

func newAPIDeps(
	catalog *product.Catalog,
	lookupService *product.LookupService,
	refresher *product.Refresher,
	db *sql.DB,
	cfg *config,
) *apiDeps {
	d := &apiDeps{
		cfg:           cfg,
		db:            db,
		readDB:        db,
		catalog:       catalog,
		lookupService: lookupService,
		refresher:     refresher,
		contributor:   product.UnconfiguredContributor{},
		reg:           telemetry.NewRegistry(),
		registry:      cfg.registry,
		ledger:        cfg.ledger,
		envFallback:   cfg.providerEnv,
	}
	if cfg.readDB != nil {
		d.readDB = cfg.readDB
		if catalog != nil {
			catalog.WithReader(cfg.readDB)
		}
	}
	if cfg.contributor != nil {
		d.contributor = cfg.contributor
	}
	if d.registry == nil {
		d.registry = cart.NewRegistry()
	}
	if d.ledger == nil {
		d.ledger = cart.NewLedger(db).WithReader(d.readDB)
	}

	d.broadcaster = cfg.broadcaster
	if d.broadcaster == nil {
		d.broadcaster = events.NewBroadcaster()
	}
	d.broadcaster.SetCursor(func(householdID, scope string) string {
		cursor, err := changes.Current(context.Background(), db, householdID, scope)
		if err != nil {
			return ""
		}
		return cursor
	})
	// The headless listener publishes on this same broadcaster, so the observer
	// has to be attached to the shared instance rather than a private one.
	d.broadcaster.SetObserver(publishObserver{reg: d.reg})
	d.reg.SetSubscriberCount(d.broadcaster.SubscriberCount)
	d.reg.SetBackupStatus(cfg.backupStatus)

	d.wireScannerMode()

	d.supplySvc = supply.Open(db).WithReader(d.readDB)
	d.scanQueue = scan.NewQueue(db).WithReader(d.readDB)
	d.scanQueue.Broadcaster = d.broadcaster
	d.scanQueue.Ledger = providerLedgerReset{ledger: d.ledger, registry: d.registry}
	d.scanQueue.Supply = d.supplySvc

	// The broadcaster is set before the engine copies the pantry below.
	d.pantry = inventory.NewPantry(db).WithReader(d.readDB)
	d.pantry.Broadcaster = d.broadcaster
	d.scanQueue.Pantry = d.pantry

	d.groups = group.NewGroups(db).WithReader(d.readDB)
	d.groups.SetHints(d.broadcaster)
	d.restockTargets = restock.NewTargets(db).WithReader(d.readDB)

	d.wireShopping()
	d.wireCart()
	d.pushSubscriptions = push.NewSubscriptions(db)
	return d
}

// wireScannerMode resolves the control barcodes and the shared scan
// direction. One scannerMode is shared by the mode switch, config reads, scan
// creation, and (when the process passes it in) the headless listener. A
// change, including the idle return to scan-out, publishes scanner_mode on the
// broadcaster those subscribers already use.
func (d *apiDeps) wireScannerMode() {
	// Fall back per field so a caller that sets only one control barcode keeps
	// the value it provided instead of reverting both to defaults.
	d.scannerConfig = ScannerConfig{StockInBarcode: defaultStockInBarcode, StockOutBarcode: defaultStockOutBarcode}
	if d.cfg.scannerConfig.StockInBarcode != "" {
		d.scannerConfig.StockInBarcode = d.cfg.scannerConfig.StockInBarcode
	}
	if d.cfg.scannerConfig.StockOutBarcode != "" {
		d.scannerConfig.StockOutBarcode = d.cfg.scannerConfig.StockOutBarcode
	}

	d.mode = d.cfg.scannerMode
	if d.mode == nil {
		d.mode = newScannerMode(nil)
	}
	primaryID := ""
	if d.db != nil {
		if scope, err := auth.PrimaryScope(context.Background(), d.db); err == nil {
			primaryID = scope.HouseholdID()
		}
	}
	if d.mode.publish == nil {
		broadcaster := d.broadcaster
		d.mode.mu.Lock()
		d.mode.publish = func(dir scan.ScanDirection) {
			if primaryID != "" {
				broadcaster.PublishScannerModeFor(primaryID, dir)
				return
			}
			broadcaster.PublishScannerModeEvent(dir)
		}
		d.mode.mu.Unlock()
	}
	d.modes = newModeBook(d.mode, primaryID, d.db, d.broadcaster)
}

func (d *apiDeps) wireShopping() {
	d.shoppingList = shopping.NewStore(d.db).WithReader(d.readDB)
	d.shoppingList.SetHints(d.broadcaster)
	d.shoppingList.SetTripBoundary(tripBoundaryForNewCart)
	trips := &trip.Maintainer{
		Planner: func(ctx context.Context, householdID string, tripSeq int, tx *sql.Tx) ([]trip.BoundaryChange, error) {
			scope, err := tenant.New(householdID)
			if err != nil {
				return nil, err
			}
			return tripBoundaryForNewCart(ctx, scope, tripSeq, tx)
		},
		PutAway: func(ctx context.Context, scope tenant.Scope, tx *sql.Tx, now time.Time) error {
			if err := cart.NewLedger(d.db).ResetAllProvidersTx(ctx, scope, tx, cart.RestartPutAway, now); err != nil {
				return err
			}
			return shopping.DropCheckedAutoRowsTx(ctx, scope, tx)
		},
	}
	if d.cfg.tripPlanner != nil {
		trips.Planner = d.cfg.tripPlanner
	}
	d.shoppingList.SetTrips(trips)
	d.scanQueue.Trips = trips
	d.listCoalescer = shopping.NewListCoalescer(d.db, d.readDB, supplyPlanSnapshot(supply.Open(d.readDB), d.pantry, d.shoppingList), d.shoppingList)
	if d.cfg.listCoalescer != nil {
		d.listCoalescer = d.cfg.listCoalescer
	}
	coalescer := d.listCoalescer
	d.afterCommit = func(ctx context.Context, scope tenant.Scope, stockOut bool, units int, productIDs []string) {
		coalescer.CoalescerAfterStockCommit(ctx, scope, productIDs, stockOut, units)
	}
	db, pantry, shoppingList, supplySvc := d.db, d.pantry, d.shoppingList, d.supplySvc
	d.refreshPlan = func(ctx context.Context) error {
		scope, err := requestScope(ctx)
		if err != nil {
			scope, err = auth.PrimaryScope(ctx, db)
			if err != nil {
				return err
			}
		}
		_, err = stageShoppingPlan(ctx, scope, pantry, shoppingList, supplySvc, time.Now())
		return err
	}
}

func (d *apiDeps) wireCart() {
	d.connDir = connection.NewDirectory(d.db)
	d.credentialVault = appcred.NewVault(d.db)
	d.engine = cart.NewEngine(d.registry, d.ledger, connection.NewTokenBroker(d.connDir))
	d.engine.SetResultRecorder(cart.NewResultRecorder(d.db))
	d.engine.SetCredentialVault(d.credentialVault)
	d.engine.SetShoppingList(d.shoppingList)
	d.engine.SetPantry(*d.pantry)
	d.engine.SetConsumptionLog(*consumption.NewLog(d.db))
	if d.catalog != nil {
		d.engine.SetCatalog(*d.catalog)
	}
	d.sendResults = cart.NewResultRecorder(d.db)
	if p, ok := d.registry.Get(cart.ProviderID("kroger")); ok {
		d.krogerAdapter, _ = p.(*kroger.Adapter)
	}
}

func registerSystemRoutes(apiMux *http.ServeMux, d *apiDeps) {
	cfg := d.cfg
	apiMux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")

		response := `{"status":"ok"}`
		if cfg.statusFn != nil {
			status := cfg.statusFn()
			scannerJSON, _ := json.Marshal(status)
			response = fmt.Sprintf(`%s,"scanner":%s}`, response[:len(response)-1], scannerJSON)
		}
		if cfg.accountsSvc != nil {
			if code := cfg.accountsSvc.SetupHealth(r.Context()); code != "" {
				response = fmt.Sprintf(`%s,"setupCode":%q}`, response[:len(response)-1], code)
			}
		}
		fmt.Fprintln(w, response)
	})

	eventsHandler := &EventsHandler{Broadcaster: d.broadcaster, Telemetry: d.reg, Shutdown: cfg.streamShutdown}
	if cfg.accountsSvc != nil {
		eventsHandler.Streams = cfg.accountsSvc.Streams()
	}
	apiMux.HandleFunc("GET /api/events", eventsHandler.Handle)
	// Caddy serves this exact path without the household password, beside
	// telemetry, and isPublicPath leaves it open when X-Pantry-Entry is set.
	// An agent compares commit with master to see that a deploy landed.
	apiMux.HandleFunc("GET /api/build", HandleJSON(handleBuildInfo))

	apiMux.HandleFunc("GET /api/client-config", HandleJSON(clientConfigHandler(cfg.sentryBrowser)))

	telemetryHandler := &TelemetryHandler{Registry: d.reg}
	apiMux.HandleFunc("GET /api/telemetry", telemetryHandler.Get)
	apiMux.HandleFunc("POST /api/telemetry/client", telemetryHandler.PostClient)

	// Caddy does not put this path behind the household login. The signature
	// check is what keeps an unsigned request from deploying.
	apiMux.HandleFunc("POST /api/deploy-hook", deployhook.New(cfg.deployHookSecret, cfg.deployHookPath).ServeHTTP)

	// Open before household login so a signed-out page can report a failure.
	// syncGate also lets this path through. Nothing else is exempted with it.
	tunnelCfg := cfg.sentryTunnel
	tunnelCfg.Registry = d.reg
	tunnelCfg.ClientKey = clientKey
	apiMux.Handle(sentryTunnelRoute, sentryproxy.NewTunnel(tunnelCfg))

	apiMux.HandleFunc("GET /api/sync/snapshot", (&syncSnapshotHandler{DB: d.readDB, Token: cfg.syncToken}).ServeHTTP)
}

// registerScannerRoutes wires the mode switch and config reads. The mode
// handler publishes through the same broadcaster GET /api/events uses, so a
// browser-initiated mode switch reaches every subscriber exactly as a headless
// control-barcode scan does.
func registerScannerRoutes(apiMux *http.ServeMux, d *apiDeps) {
	scannerModeHandler := &ScannerModeHandler{Mode: d.mode, Book: d.modes}
	scannerConfigHandler := &ScannerConfigHandler{Config: d.scannerConfig, Mode: d.mode, Book: d.modes, Status: d.cfg.statusFn}
	if svc := d.cfg.accountsSvc; svc != nil {
		scannerConfigHandler.HouseholdOnline = svc.HouseholdCaptureOnline
	}
	apiMux.HandleFunc("POST /api/scanner/mode", HandleJSON(scannerModeHandler.Handle))
	apiMux.HandleFunc("GET /api/scans/mode", HandleJSON(scannerModeHandler.Get))
	apiMux.HandleFunc("POST /api/scans/mode", HandleJSON(scannerModeHandler.Handle))
	apiMux.HandleFunc("GET /api/scanner/config", HandleJSON(scannerConfigHandler.Handle))
}

func registerProductRoutes(apiMux *http.ServeMux, d *apiDeps) {
	catalog, contributor := d.catalog, d.contributor
	lookupHandler := &LookupHandler{Service: d.lookupService, Groups: d.groups}
	listHandler := &ListHandler{Catalog: catalog}
	createHandler := &CreateHandler{Catalog: catalog, Contributor: contributor, Pantry: d.pantry, Events: d.broadcaster, Groups: d.groups}
	updateHandler := &UpdateHandler{Catalog: catalog, Contributor: contributor, Groups: d.groups}
	overrideHandler := &OverrideCreateHandler{Catalog: catalog}
	refreshHandler := &RefreshHandler{Refresher: d.refresher, Catalog: catalog}
	settingsGetHandler := &ContributionSettingsGetHandler{Catalog: catalog, Contributor: contributor}
	settingsPutHandler := &ContributionSettingsPutHandler{Catalog: catalog, Contributor: contributor}
	contributionsHandler := &ContributionsListHandler{Catalog: catalog}
	productContributionsHandler := &ProductContributionsHandler{Catalog: catalog}
	productGetHandler := &ProductGetHandler{Catalog: catalog}
	productSearchHandler := &ProductSearchHandler{Catalog: catalog}
	productEnsureItemHandler := &ProductEnsureItemHandler{Catalog: catalog, Pantry: d.pantry, Events: d.broadcaster}

	apiMux.HandleFunc("GET /api/products/lookup", HandleJSON(lookupHandler.Handle))
	apiMux.HandleFunc("GET /api/products/search", HandleJSON(productSearchHandler.Handle))
	apiMux.HandleFunc("GET /api/products", HandleJSON(listHandler.Handle))
	apiMux.HandleFunc("GET /api/products/{id}", HandleJSON(productGetHandler.Handle))
	apiMux.HandleFunc("POST /api/products", HandleJSON(createHandler.Handle))
	apiMux.HandleFunc("PUT /api/products/{id}", HandleJSON(updateHandler.Handle))
	apiMux.HandleFunc("POST /api/products/overrides", HandleJSON(overrideHandler.Handle))
	apiMux.HandleFunc("POST /api/products/{id}/refresh", HandleJSON(refreshHandler.Handle))
	apiMux.HandleFunc("GET /api/products/{id}/contributions", HandleJSON(productContributionsHandler.Handle))
	apiMux.HandleFunc("POST /api/products/{id}/item", HandleJSON(productEnsureItemHandler.Handle))
	apiMux.HandleFunc("GET /api/contributions", HandleJSON(contributionsHandler.Handle))
	apiMux.HandleFunc("GET /api/settings/contribution", HandleJSON(settingsGetHandler.Handle))
	apiMux.HandleFunc("PUT /api/settings/contribution", HandleJSON(settingsPutHandler.Handle))
}

func registerScanRoutes(apiMux *http.ServeMux, d *apiDeps) {
	scanQueue := d.scanQueue
	scanCreateHandler := &ScanCreateHandler{
		Queue:         scanQueue,
		LookupService: d.lookupService,
		Events:        d.broadcaster,
		Mode:          d.mode,
		Modes:         d.modes,
	}
	scanListHandler := &ScanListHandler{Queue: scanQueue, DB: d.readDB, Groups: d.groups}
	scanHistoryHandler := &ScanHistoryHandler{Queue: scanQueue}
	scanUpdateHandler := &ScanUpdateHandler{Queue: scanQueue}
	scanCommitHandler := &ScanCommitHandler{Queue: scanQueue, AfterCommit: d.afterCommit}
	scanLinkSuggestionsHandler := &ScanLinkSuggestionsHandler{Queue: scanQueue}
	scanBatchCommitHandler := &ScanBatchCommitHandler{Queue: scanQueue, AfterCommit: d.afterCommit}

	apiMux.HandleFunc("POST /api/scans", HandleJSON(scanCreateHandler.Handle))
	apiMux.HandleFunc("GET /api/scans", HandleJSON(scanListHandler.Handle))
	apiMux.HandleFunc("GET /api/scans/history", HandleJSON(scanHistoryHandler.Handle))
	apiMux.HandleFunc("PATCH /api/scans/{id}", HandleJSON(scanUpdateHandler.Handle))
	apiMux.HandleFunc("POST /api/scans/{id}/commit", HandleJSON(scanCommitHandler.Handle))
	apiMux.HandleFunc("GET /api/scans/{id}/link-suggestions", HandleJSON(scanLinkSuggestionsHandler.Handle))
	apiMux.HandleFunc("POST /api/scans/batch-commit", HandleJSON(scanBatchCommitHandler.Handle))
}

func registerInventoryRoutes(apiMux *http.ServeMux, d *apiDeps) {
	pantry, scanQueue, supplySvc := d.pantry, d.scanQueue, d.supplySvc
	inventoryListHandler := &InventoryListHandler{Pantry: pantry, DB: d.readDB}
	inventoryInstancesListHandler := &InventoryInstancesListHandler{Pantry: pantry}
	inventoryInstanceCreateHandler := &InventoryInstanceCreateHandler{Queue: scanQueue}
	inventoryInstanceDeleteHandler := &InventoryInstanceDeleteHandler{Queue: scanQueue}
	inventoryStockOutHandler := &InventoryStockOutHandler{Queue: scanQueue}
	inventoryWipeHandler := &InventoryWipeHandler{Supply: supplySvc}

	apiMux.HandleFunc("GET /api/inventory", HandleJSON(inventoryListHandler.Handle))
	apiMux.HandleFunc("GET /api/inventory/{itemId}/instances", HandleJSON(inventoryInstancesListHandler.Handle))
	apiMux.HandleFunc("POST /api/inventory/{itemId}/instances", HandleJSON(inventoryInstanceCreateHandler.Handle))
	apiMux.HandleFunc("POST /api/inventory/{itemId}/stock-out", HandleJSON(inventoryStockOutHandler.Handle))
	apiMux.HandleFunc("DELETE /api/inventory/instances/{instanceId}", HandleJSON(inventoryInstanceDeleteHandler.Handle))
	apiMux.HandleFunc("POST /api/inventory/wipe", HandleJSON(inventoryWipeHandler.Handle))

	supplySettingsGetHandler := &SupplySettingsGetHandler{Supply: supplySvc}
	supplySettingsPutHandler := &SupplySettingsPutHandler{Supply: supplySvc}
	supplyOverrideGetHandler := &SupplyOverrideGetHandler{Targets: d.restockTargets, Groups: d.groups}
	supplyOverridePutHandler := &SupplyOverridePutHandler{Targets: d.restockTargets, Groups: d.groups}
	onboardingCompleteHandler := &OnboardingCompleteHandler{Supply: supplySvc}
	apiMux.HandleFunc("GET /api/settings/supply", HandleJSON(supplySettingsGetHandler.Handle))
	apiMux.HandleFunc("PUT /api/settings/supply", HandleJSON(supplySettingsPutHandler.Handle))
	apiMux.HandleFunc("GET /api/products/{id}/supply-override", HandleJSON(supplyOverrideGetHandler.Handle))
	apiMux.HandleFunc("PUT /api/products/{id}/supply-override", HandleJSON(supplyOverridePutHandler.Handle))
	apiMux.HandleFunc("POST /api/onboarding/complete", HandleJSON(onboardingCompleteHandler.Handle))

	// Target quantity remains a stored field. It does not decide a shopping line.
	setTargetQuantityHandler := &SetTargetQuantityHandler{Pantry: pantry}
	apiMux.HandleFunc("POST /api/items/{itemId}/target-quantity", HandleJSON(setTargetQuantityHandler.Handle))
	setReplenishmentModeHandler := &SetReplenishmentModeHandler{Pantry: pantry}
	apiMux.HandleFunc("POST /api/items/{itemId}/replenishment-mode", HandleJSON(setReplenishmentModeHandler.Handle))
}

func registerHistoryRoutes(apiMux *http.ServeMux, d *apiDeps) {
	historyHandler := &HistoryHandler{Journal: history.NewJournal(d.db).WithReader(d.readDB), Pantry: d.pantry, Events: d.broadcaster}
	apiMux.HandleFunc("GET /api/history", HandleJSON(historyHandler.Household))
	apiMux.HandleFunc("GET /api/items/{itemId}/history", HandleJSON(historyHandler.Product))
	apiMux.HandleFunc("GET /api/groups/{groupId}/history", HandleJSON(historyHandler.Group))
	apiMux.HandleFunc("PATCH /api/moves/{id}", HandleJSON(historyHandler.SetQuantity))
	apiMux.HandleFunc("GET /api/moves/{id}/preview", HandleJSON(historyHandler.PreviewUndo))
	apiMux.HandleFunc("DELETE /api/moves/{id}", HandleJSON(historyHandler.Undo))
}

func registerRestockRoutes(apiMux *http.ServeMux, d *apiDeps) {
	restockHandler := &RestockHandler{Targets: d.restockTargets, Refresh: d.refreshPlan}
	apiMux.HandleFunc("GET /api/restock", HandleJSON(restockHandler.Snapshot))
	apiMux.HandleFunc("PUT /api/restock/household", HandleJSON(restockHandler.PutHousehold))
	apiMux.HandleFunc("PUT /api/restock/items/{itemId}", HandleJSON(restockHandler.PutItem))
	apiMux.HandleFunc("DELETE /api/restock/items/{itemId}", HandleJSON(restockHandler.DeleteItem))
	apiMux.HandleFunc("POST /api/restock/items/{itemId}/dont-restock", HandleJSON(restockHandler.DontRestock))
	apiMux.HandleFunc("POST /api/restock/items/{itemId}/categories", HandleJSON(restockHandler.AddItemCategory))
	apiMux.HandleFunc("DELETE /api/restock/items/{itemId}/categories/{categoryId}", HandleJSON(restockHandler.RemoveItemCategory))
	apiMux.HandleFunc("GET /api/restock/categories", HandleJSON(restockHandler.Categories))
	apiMux.HandleFunc("POST /api/restock/categories", HandleJSON(restockHandler.CreateCategory))
	apiMux.HandleFunc("PUT /api/restock/categories/{id}/target", HandleJSON(restockHandler.PutCategoryTarget))
	apiMux.HandleFunc("POST /api/restock/categories/{id}/preview", HandleJSON(restockHandler.PreviewCategory))
	apiMux.HandleFunc("PATCH /api/restock/categories/{id}", HandleJSON(restockHandler.RenameCategory))
	apiMux.HandleFunc("POST /api/restock/categories/{id}/merge", HandleJSON(restockHandler.MergeCategory))
	apiMux.HandleFunc("DELETE /api/restock/categories/{id}", HandleJSON(restockHandler.DeleteCategory))
	apiMux.HandleFunc("POST /api/restock/groups/{id}/preview", HandleJSON(restockHandler.PreviewGroup))
	apiMux.HandleFunc("GET /api/restock/suggestions", HandleJSON(restockHandler.Suggestions))
	apiMux.HandleFunc("POST /api/restock/suggestions/apply", HandleJSON(restockHandler.ApplySuggestions))
	apiMux.HandleFunc("POST /api/restock/suggestions/dismiss", HandleJSON(restockHandler.DismissSuggestions))
}

func registerGroupRoutes(apiMux *http.ServeMux, d *apiDeps) {
	groupHandler := &GroupHandler{Groups: d.groups, Supply: d.supplySvc, Refresh: d.refreshPlan}
	apiMux.HandleFunc("GET /api/groups", HandleJSON(groupHandler.List))
	apiMux.HandleFunc("POST /api/groups", HandleJSON(groupHandler.Create))
	apiMux.HandleFunc("POST /api/groups/preview", HandleJSON(groupHandler.Preview))
	apiMux.HandleFunc("GET /api/groups/{id}", HandleJSON(groupHandler.Get))
	apiMux.HandleFunc("PATCH /api/groups/{id}", HandleJSON(groupHandler.Patch))
	apiMux.HandleFunc("DELETE /api/groups/{id}", HandleJSON(groupHandler.Delete))
	apiMux.HandleFunc("POST /api/groups/{id}/members", HandleJSON(groupHandler.AddMembers))
	apiMux.HandleFunc("DELETE /api/groups/{id}/members/{productId}", HandleJSON(groupHandler.RemoveMember))
	apiMux.HandleFunc("PUT /api/groups/{id}/members/{productId}/restock", HandleJSON(groupHandler.PutMemberRestock))
	apiMux.HandleFunc("PUT /api/groups/{id}/rule", HandleJSON(groupHandler.PutRule))
	apiMux.HandleFunc("PUT /api/groups/{id}/target", HandleJSON(groupHandler.PutTarget))
	apiMux.HandleFunc("GET /api/group-suggestions", HandleJSON(groupHandler.ListSuggestions))
	apiMux.HandleFunc("POST /api/group-suggestions/rescan", HandleJSON(groupHandler.Rescan))
	apiMux.HandleFunc("POST /api/group-suggestions/from-scan", HandleJSON(groupHandler.NoteFromScan))
	apiMux.HandleFunc("POST /api/group-suggestions/{id}/accept", HandleJSON(groupHandler.AcceptSuggestion))
	apiMux.HandleFunc("POST /api/group-suggestions/{id}/dismiss", HandleJSON(groupHandler.DismissSuggestion))
	apiMux.HandleFunc("POST /api/group-suggestions/{id}/skip", HandleJSON(groupHandler.SkipSuggestion))
	apiMux.HandleFunc("GET /api/settings/group-rule", HandleJSON(groupHandler.GetDefaultRule))
	apiMux.HandleFunc("PUT /api/settings/group-rule", HandleJSON(groupHandler.PutDefaultRule))
}

func registerShoppingRoutes(apiMux *http.ServeMux, d *apiDeps) {
	db, readDB := d.db, d.readDB
	shoppingList, pantry, supplySvc, coalescer := d.shoppingList, d.pantry, d.supplySvc, d.listCoalescer
	ledger, registry, credentialVault := d.ledger, d.registry, d.credentialVault

	shoppingListGetHandler := &ShoppingListGetHandler{
		ShoppingList: shoppingList, Pantry: pantry, Ledger: ledger, Registry: registry,
		Adjustments: shoppingList, Credentials: credentialVault, DB: db, ReadDB: readDB,
		Supply: supplySvc, Coalescer: coalescer, Shopping: shoppingList,
		ConnectionDir: d.connDir, ProviderEnv: d.envFallback,
	}
	shoppingListSummaryHandler := &ShoppingListSummaryHandler{
		ShoppingList: shoppingList, Pantry: pantry, Ledger: ledger, Registry: registry,
		Adjustments: shoppingList, Credentials: credentialVault, DB: db, ReadDB: readDB,
		Supply: supplySvc, Coalescer: coalescer, Shopping: shoppingList,
		ConnectionDir: d.connDir, ProviderEnv: d.envFallback,
	}
	if d.cfg.accountsSvc != nil {
		shoppingListGetHandler.Auth = d.cfg.accountsSvc
		shoppingListSummaryHandler.Auth = d.cfg.accountsSvc
	}
	shoppingListFillHandler := &ShoppingListFillHandler{
		ShoppingList: shoppingList, Shopping: shoppingList, Coalescer: coalescer,
		Pantry: pantry, Supply: supplySvc, Ledger: ledger, Registry: registry,
		Adjustments: shoppingList, Credentials: credentialVault, DB: db,
	}
	shoppingListItemCreateHandler := &ShoppingListItemCreateHandler{ShoppingList: shoppingList, Pantry: pantry}
	shoppingListItemDeleteHandler := &ShoppingListItemDeleteHandler{ShoppingList: shoppingList}
	shoppingListItemUpdateHandler := &ShoppingListItemUpdateHandler{ShoppingList: shoppingList}
	shoppingListExportHandler := &ShoppingListExportHandler{
		ShoppingList: shoppingList, Coalescer: coalescer,
		Pantry:      pantry,
		Provisioner: d.engine,
		Ledger:      ledger,
		Registry:    registry,
		Connections: d.connDir,
		Credentials: credentialVault,
		Env:         d.envFallback,
		DB:          db,
	}
	shoppingDealPutHandler := &ShoppingDealPutHandler{ShoppingList: shoppingList, Pantry: pantry}
	shoppingDealDeleteHandler := &ShoppingDealDeleteHandler{ShoppingList: shoppingList}
	shoppingListUndoRemoveHandler := &ShoppingListUndoRemoveHandler{ShoppingList: shoppingList, Pantry: pantry, Supply: supplySvc}
	shoppingListSendResultsHandler := &ShoppingListSendResultsHandler{
		SendResults: d.sendResults,
		Registry:    registry,
		Credentials: credentialVault,
	}
	shoppingListAdjustmentHandler := &ShoppingListAdjustmentHandler{ShoppingList: shoppingList}
	unknownResolutionHandler := &UnknownResolutionHandler{
		ShoppingList: shoppingList,
		Ledger:       ledger,
		SendResults:  d.sendResults,
	}

	apiMux.HandleFunc("GET /api/shopping-list", HandleJSON(shoppingListGetHandler.Handle))
	apiMux.HandleFunc("GET /api/shopping-list/summary", HandleJSON(shoppingListSummaryHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/fill", HandleJSON(shoppingListFillHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/items", HandleJSON(shoppingListItemCreateHandler.Handle))
	apiMux.HandleFunc("DELETE /api/shopping-list/items/{id}", HandleJSON(shoppingListItemDeleteHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/items/{itemId}/undo-remove", HandleJSON(shoppingListUndoRemoveHandler.Handle))
	apiMux.HandleFunc("PATCH /api/shopping-list/items/{id}", HandleJSON(shoppingListItemUpdateHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/items/{id}/swap", HandleJSON((&ShoppingListSwapHandler{ShoppingList: shoppingList}).Handle))
	apiMux.HandleFunc("PUT /api/shopping-list/items/{id}/adjustment", HandleJSON(shoppingListAdjustmentHandler.Handle))
	apiMux.HandleFunc("DELETE /api/shopping-list/items/{id}/adjustment", HandleJSON(shoppingListAdjustmentHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/items/{id}/unknown-resolution", HandleJSON(unknownResolutionHandler.Handle))
	apiMux.HandleFunc("PUT /api/shopping-list/deals", HandleJSON(shoppingDealPutHandler.Handle))
	apiMux.HandleFunc("DELETE /api/shopping-list/deals/{itemId}", HandleJSON(shoppingDealDeleteHandler.Handle))
	apiMux.HandleFunc("POST /api/shopping-list/export", HandleJSON(shoppingListExportHandler.Handle))
	apiMux.HandleFunc("GET /api/shopping-list/send-results", HandleJSON(shoppingListSendResultsHandler.Handle))
}

func registerStoreRoutes(apiMux *http.ServeMux, d *apiDeps) {
	storesHandler := &StoresHandler{
		Stores:   store.NewCatalog(d.db),
		Registry: d.registry,
		Env:      d.envFallback,
		Vault:    d.credentialVault,
	}
	if d.cfg.accountsSvc != nil {
		storesHandler.Auth = d.cfg.accountsSvc
	}
	apiMux.HandleFunc("GET /api/stores", HandleJSON(storesHandler.HandleList))
	apiMux.HandleFunc("POST /api/stores", HandleJSON(storesHandler.HandleCreate))
	apiMux.HandleFunc("PUT /api/stores/order", HandleJSON(storesHandler.HandleOrder))
	apiMux.HandleFunc("PUT /api/stores/default", HandleJSON(storesHandler.HandleDefault))
	apiMux.HandleFunc("GET /api/stores/{id}/removal-preview", HandleJSON(storesHandler.HandleRemovalPreview))
	apiMux.HandleFunc("PATCH /api/stores/{id}", HandleJSON(storesHandler.HandlePatch))
	apiMux.HandleFunc("DELETE /api/stores/{id}", HandleJSON(storesHandler.HandleDelete))
	tags := &StoreTagsHandler{Stores: storesHandler.Stores}
	apiMux.HandleFunc("GET /api/products/{id}/stores", HandleJSON(tags.GetProduct))
	apiMux.HandleFunc("PUT /api/products/{id}/stores", HandleJSON(tags.PutProduct))
	apiMux.HandleFunc("GET /api/groups/{id}/stores", HandleJSON(tags.GetGroup))
	apiMux.HandleFunc("PUT /api/groups/{id}/stores", HandleJSON(tags.PutGroup))
}

func registerProviderRoutes(apiMux *http.ServeMux, d *apiDeps) {
	providersHandler := &ProvidersHandler{
		Registry:      d.registry,
		ConnectionDir: d.connDir,
		Credentials:   d.credentialVault,
		EnvFallback:   d.envFallback,
		Kroger:        d.krogerAdapter,
	}
	if d.cfg.accountsSvc != nil {
		providersHandler.Auth = d.cfg.accountsSvc
	}

	listProvidersHandler := &ListProvidersHandler{ProvidersHandler: *providersHandler}
	providerAuthorizeHandler := &ProviderAuthorizeHandler{ProvidersHandler: *providersHandler}
	providerCallbackHandler := &ProviderCallbackHandler{ProvidersHandler: *providersHandler}
	providerDisconnectHandler := &ProviderDisconnectHandler{ProvidersHandler: *providersHandler}
	providerLedgerHandler := &ProviderLedgerHandler{
		ProvidersHandler: *providersHandler,
		Ledger:           d.ledger,
	}
	providerLedgerGetHandler := &ProviderLedgerGetHandler{ProviderLedgerHandler: *providerLedgerHandler}
	providerLedgerResetHandler := &ProviderLedgerResetHandler{
		ProviderLedgerHandler: *providerLedgerHandler,
		ShoppingList:          d.shoppingList,
	}

	apiMux.HandleFunc("GET /api/providers", HandleJSON(listProvidersHandler.Handle))
	apiMux.HandleFunc("GET /api/providers/{providerId}/authorize", HandleJSON(providerAuthorizeHandler.Handle))
	apiMux.HandleFunc("GET /api/providers/{providerId}/callback", HandleJSON(providerCallbackHandler.Handle))
	apiMux.HandleFunc("DELETE /api/providers/{providerId}/connection", HandleJSON(providerDisconnectHandler.Handle))
	apiMux.HandleFunc("PUT /api/providers/{providerId}/credentials", HandleJSON((&ProviderCredentialPutHandler{ProvidersHandler: *providersHandler}).Handle))
	apiMux.HandleFunc("DELETE /api/providers/{providerId}/credentials", HandleJSON((&ProviderCredentialDeleteHandler{ProvidersHandler: *providersHandler}).Handle))
	apiMux.HandleFunc("GET /api/providers/{providerId}/ledger", HandleJSON(providerLedgerGetHandler.Handle))
	apiMux.HandleFunc("POST /api/providers/{providerId}/ledger/reset", HandleJSON(providerLedgerResetHandler.Handle))
}

func registerPushRoutes(apiMux *http.ServeMux, d *apiDeps) {
	pushHandler := &PushHandler{Subscriptions: d.pushSubscriptions, Keys: d.cfg.push}
	apiMux.HandleFunc("GET /api/push/vapid-public-key", HandleJSON(pushHandler.PublicKey))
	apiMux.HandleFunc("POST /api/push/subscriptions", HandleJSON(pushHandler.Save))
	apiMux.HandleFunc("DELETE /api/push/subscriptions", HandleJSON(pushHandler.Delete))
}

// wireAccounts builds the account gate that registerAccounts and NewHandler's
// middleware use, and connects the account service to live events, operator
// push alerts and device scan ingest. It does nothing when accounts are off.
func wireAccounts(d *apiDeps) {
	cfg := d.cfg
	if cfg.accountsSvc == nil {
		return
	}
	krogerApp := &KrogerAppHandler{
		DB: d.db, Vault: d.credentialVault, Auth: cfg.accountsSvc,
		Env: d.envFallback, Site: cfg.site, Kroger: d.krogerAdapter,
	}
	cfg.gate = &accounts{
		svc:       cfg.accountsSvc,
		site:      cfg.site,
		stockIn:   d.scannerConfig.StockInBarcode,
		stockOut:  d.scannerConfig.StockOutBarcode,
		krogerApp: krogerApp,
	}
	cfg.accountsSvc.SetHints(d.broadcaster)
	cfg.accountsSvc.SetLive(d.broadcaster)
	sender := push.NewSender(d.pushSubscriptions, cfg.push)
	cfg.accountsSvc.SetOperatorPush(func(ctx context.Context, note auth.OperatorNote) {
		sender.NotifyOperators(ctx, push.Notice{
			Title: note.Title,
			Body:  note.Body,
			Tag:   "operator-" + note.Kind,
			URL:   "/",
		})
	})
	devicingest.Attach(cfg.accountsSvc, d.scanQueue, d.lookupService)
}

// startPushListener sends scan alerts for the primary household. It listens
// on the broadcaster this mux already publishes scans on, including scans
// from the headless reader when it shares that broadcaster.
func startPushListener(d *apiDeps) {
	if d.db == nil {
		return
	}
	if primary, err := auth.PrimaryScope(context.Background(), d.db); err == nil {
		push.Listen(d.cfg.streamShutdown.listenContext(), primary, d.broadcaster, push.NewSender(d.pushSubscriptions, d.cfg.push), d.scanQueue)
	}
}
