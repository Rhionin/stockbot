package config

import (
	"strings"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestDurationSettings(t *testing.T) {
	tests := []struct {
		name string
		key  string
		raw  string
		want time.Duration
		warn bool
	}{
		{"cache default", "PRODUCT_CACHE_TTL", "", DefaultProductCacheTTL, false},
		{"cache parsed", "PRODUCT_CACHE_TTL", "1h", time.Hour, false},
		{"cache zero", "PRODUCT_CACHE_TTL", "0s", 0, false},
		{"cache invalid", "PRODUCT_CACHE_TTL", "nope", DefaultProductCacheTTL, true},
		{"miss default", "PRODUCT_MISS_TTL", "", DefaultProductMissTTL, false},
		{"miss parsed", "PRODUCT_MISS_TTL", "1m", time.Minute, false},
		{"miss invalid", "PRODUCT_MISS_TTL", "nope", DefaultProductMissTTL, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := Load(env(map[string]string{tt.key: tt.raw}))
			got := c.ProductCacheTTL
			if tt.key == "PRODUCT_MISS_TTL" {
				got = c.ProductMissTTL
			}
			if got != tt.want {
				t.Fatalf("%s = %s, want %s", tt.key, got, tt.want)
			}
			if tt.warn != (len(c.Warnings) == 1 && strings.Contains(c.Warnings[0], tt.key)) {
				t.Fatalf("warnings = %v, want warning %v", c.Warnings, tt.warn)
			}
		})
	}
}

func TestKrogerSettings(t *testing.T) {
	for raw, want := range map[string]int{"": 50, "12": 12, "0": 50, "1000": 50, "nope": 50, " 7 ": 7} {
		if got := Load(env(map[string]string{"KROGER_BATCH_SIZE": raw})).Kroger.BatchSize; got != want {
			t.Errorf("batch %q = %d, want %d", raw, got, want)
		}
	}
	for raw, want := range map[string]string{"": "PICKUP", "delivery": "DELIVERY", "pickup": "PICKUP", "teleport": "PICKUP"} {
		if got := Load(env(map[string]string{"KROGER_MODALITY": raw})).Kroger.Modality; got != want {
			t.Errorf("modality %q = %s, want %s", raw, got, want)
		}
	}
	c := Load(env(map[string]string{"DISABLE_KROGER": " true ", "KROGER_CLIENT_ID": " id ", "KROGER_MODALITY": " delivery "}))
	if !c.Kroger.Disabled || c.Kroger.ClientID != "id" || c.Kroger.ModalityRaw != "delivery" {
		t.Fatalf("kroger = %+v", c.Kroger)
	}
}

func TestDefaultsAndEmptyValues(t *testing.T) {
	c := Load(env(map[string]string{"ADDR": "", "DB_PATH": ""}))
	if c.DBPath != "pantry.db" || c.SetupDir != "/run/setup" || c.ReadConns != 4 {
		t.Fatalf("defaults = %+v", c)
	}
	if c.StockInBarcode != "STOCK_IN" || c.StockOutBarcode != "STOCK_OUT" || c.ScannerDevice != "/dev/input/pantry-scanner" || c.ScanInput != "" {
		t.Fatalf("scanner defaults = %+v", c)
	}
	if c.ExternalLookupDisabled {
		t.Fatal("external lookup should default on")
	}
	c = Load(env(map[string]string{"DB_PATH": "/x.db", "PANTRY_READ_CONNS": "40", "DISABLE_EXTERNAL_PRODUCT_LOOKUP": "true", "HEADLESS_USER_ID": "u1"}))
	if c.DBPath != "/x.db" || c.ReadConns != 16 || !c.ExternalLookupDisabled || c.RetiredScannerUserID != "u1" {
		t.Fatalf("explicit = %+v", c)
	}
}
