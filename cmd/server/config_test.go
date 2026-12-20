package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/config"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scanlistener"
	"github.com/Rhionin/stockbot/internal/server"
	"github.com/SherClockHolmes/webpush-go"
)

func TestDisabledExternalLookup(t *testing.T) {
	got := disabledExternalLookup{}.Lookup(context.Background(), "000")
	if got.Outcome != product.FanOutUnresolved {
		t.Fatalf("outcome %v", got.Outcome)
	}
	summary, err := disabledExternalLookup{}.LookupIn(context.Background(), product.ExternalSourceOpenFoodFacts, "000")
	if summary != nil || !errors.Is(err, product.ErrProductNotFound) {
		t.Fatalf("summary %v err %v", summary, err)
	}
}

func TestScanListenerConfig(t *testing.T) {
	t.Run("defaults", func(t *testing.T) {
		t.Setenv("STOCK_IN_CONTROL_BARCODE", "")
		t.Setenv("STOCK_OUT_CONTROL_BARCODE", "")
		t.Setenv("SCAN_INPUT", "")
		t.Setenv("SCANNER_DEVICE", "")
		listener, ok := loadScanListenerConfig()
		if !ok || listener.StockInBarcode != "STOCK_IN" || listener.StockOutBarcode != "STOCK_OUT" {
			t.Fatalf("listener %+v ok %v", listener, ok)
		}
		withSource, ok := loadScanListenerConfigWithSource()
		if !ok || withSource.Source != scanlistener.SourceDevice || withSource.DevicePath != "/dev/input/pantry-scanner" {
			t.Fatalf("sourced %+v ok %v", withSource, ok)
		}
	})
	t.Run("stdin and custom device", func(t *testing.T) {
		t.Setenv("SCAN_INPUT", "stdin")
		t.Setenv("SCANNER_DEVICE", "/tmp/scanner")
		t.Setenv("STOCK_IN_CONTROL_BARCODE", "IN")
		t.Setenv("STOCK_OUT_CONTROL_BARCODE", "OUT")
		listener, ok := loadScanListenerConfigWithSource()
		if !ok || listener.Source != scanlistener.SourceStdin || listener.DevicePath != "/tmp/scanner" {
			t.Fatalf("listener %+v ok %v", listener, ok)
		}
	})
	t.Run("invalid source still starts", func(t *testing.T) {
		t.Setenv("SCAN_INPUT", "camera")
		t.Setenv("STOCK_IN_CONTROL_BARCODE", "IN")
		t.Setenv("STOCK_OUT_CONTROL_BARCODE", "OUT")
		listener, ok := loadScanListenerConfigWithSource()
		if !ok || listener.Source != scanlistener.SourceDevice {
			t.Fatalf("listener %+v ok %v", listener, ok)
		}
	})
	t.Run("identical control barcodes do not start", func(t *testing.T) {
		t.Setenv("STOCK_IN_CONTROL_BARCODE", "SAME")
		t.Setenv("STOCK_OUT_CONTROL_BARCODE", "SAME")
		if _, ok := loadScanListenerConfig(); ok {
			t.Fatal("matching barcodes started the deprecated listener")
		}
		if _, ok := loadScanListenerConfigWithSource(); ok {
			t.Fatal("matching barcodes started the listener")
		}
	})
}

func TestLoadPushAndHousehold(t *testing.T) {
	t.Setenv("VAPID_PUBLIC_KEY", "")
	t.Setenv("VAPID_PRIVATE_KEY", "")
	if loadPushConfig().Configured() {
		t.Fatal("missing VAPID keys should leave push off")
	}
	private, public, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("vapid: %v", err)
	}
	t.Setenv("VAPID_PUBLIC_KEY", public)
	t.Setenv("VAPID_PRIVATE_KEY", "not-a-key")
	if loadPushConfig().Configured() {
		t.Fatal("a partial VAPID pair should leave push off")
	}
	t.Setenv("VAPID_PRIVATE_KEY", private)
	if !loadPushConfig().Configured() {
		t.Fatal("a VAPID pair should turn push on")
	}

}

func TestConfiguredStartupServesHealth(t *testing.T) {
	t.Setenv("PRODUCT_CACHE_TTL", "1h")
	t.Setenv("PRODUCT_MISS_TTL", "1m")
	t.Setenv("DISABLE_KROGER", "true")
	t.Setenv("DISABLE_EXTERNAL_PRODUCT_LOOKUP", "true")
	t.Setenv("PANTRY_AUTH_FILE", "")
	t.Setenv("VAPID_PUBLIC_KEY", "")
	t.Setenv("VAPID_PRIVATE_KEY", "")
	t.Setenv("STOCK_IN_CONTROL_BARCODE", "IN")
	t.Setenv("STOCK_OUT_CONTROL_BARCODE", "OUT")
	t.Setenv("SCAN_INPUT", "stdin")
	db := newCartDB(t)
	registry, ledger, providerEnv := loadCartRegistry(db)
	listener, ok := loadScanListenerConfigWithSource()
	if !ok || listener.Source != scanlistener.SourceStdin {
		t.Fatalf("listener %+v ok %v", listener, ok)
	}
	catalog := product.NewCatalog(db)
	upstream := disabledExternalLookup{}
	refresher := &product.Refresher{
		Catalog: catalog, Upstream: upstream, TTL: config.FromProcess().ProductCacheTTL, ExternalLookupEnabled: false,
	}
	lookup := &product.LookupService{
		Catalog: catalog, Upstream: upstream, Refresher: refresher, MissTTL: config.FromProcess().ProductMissTTL,
	}
	handler, _ := server.NewHandler(catalog, lookup, refresher, db,
		server.WithCartRegistry(registry, ledger),
		server.WithProviderEnv(providerEnv),
		server.WithPush(loadPushConfig()),
		server.WithScannerConfig(server.ScannerConfig{StockInBarcode: listener.StockInBarcode, StockOutBarcode: listener.StockOutBarcode}),
	)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health %d %s", rec.Code, rec.Body.String())
	}
	if config.FromProcess().ProductCacheTTL != time.Hour || config.FromProcess().ProductMissTTL != time.Minute {
		t.Fatal("startup did not keep the configured TTLs")
	}
}
