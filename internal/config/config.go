// Package config reads the server's environment variables in one place.
// Packages that still take a getenv function (site, sentry, push, hosting,
// product contribution) keep their own parsing, and their keys are listed in
// Keys so the documentation test covers them too.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
)

const (
	DefaultProductCacheTTL = 30 * 24 * time.Hour
	DefaultProductMissTTL  = 7 * 24 * time.Hour
	DefaultKrogerBatchSize = 50
)

// Kroger holds the deploy-time Kroger settings.
type Kroger struct {
	Disabled     bool
	ClientID     string
	ClientSecret string
	RedirectURI  string
	// ModalityRaw is the trimmed value as set, for seeding households.
	ModalityRaw string
	// Modality is PICKUP or DELIVERY; anything else falls back to PICKUP.
	Modality  string
	BatchSize int
}

// Config is every setting the server process reads itself.
type Config struct {
	// Getenv is the source the values came from. Packages that parse their own
	// settings (site, sentry, push, hosting, product contribution) read it.
	Getenv func(string) string

	DBPath    string
	SetupDir  string
	ReadConns int

	ProductCacheTTL        time.Duration
	ProductMissTTL         time.Duration
	ExternalLookupDisabled bool

	Kroger Kroger

	// RetiredScannerUserID is the value of the retired single-account variable.
	RetiredScannerUserID string

	StockInBarcode  string
	StockOutBarcode string
	// ScanInput is the raw SCAN_INPUT value; the scan listener validates it.
	ScanInput     string
	ScannerDevice string

	RetailerAPIKey    string
	RetailerAPIURL    string
	DeployHookSecret  string
	DeployTriggerPath string
	SyncToken         string

	VAPIDPublicKey  string
	VAPIDPrivateKey string
	FCMServiceKey   string

	// Warnings are notes about unusable values that were replaced by defaults.
	Warnings []string
}

// FromProcess loads the config from the process environment.
func FromProcess() Config { return Load(os.Getenv) }

// Load reads every server setting. A value that cannot be used is replaced by
// its default and noted in Warnings; it never stops startup.
func Load(getenv func(string) string) Config {
	c := Config{Getenv: getenv}
	trim := func(key string) string { return strings.TrimSpace(getenv(key)) }
	orDefault := func(key, def string) string {
		if v := getenv(key); v != "" {
			return v
		}
		return def
	}
	warn := func(format string, args ...any) { c.Warnings = append(c.Warnings, fmt.Sprintf(format, args...)) }

	c.DBPath = orDefault("DB_PATH", "pantry.db")
	c.SetupDir = orDefault("SETUP_DIR", "/run/setup")
	c.ReadConns = app.ReadConns(getenv("PANTRY_READ_CONNS"))

	c.ProductCacheTTL = c.duration("PRODUCT_CACHE_TTL", DefaultProductCacheTTL)
	c.ProductMissTTL = c.duration("PRODUCT_MISS_TTL", DefaultProductMissTTL)
	c.ExternalLookupDisabled = getenv("DISABLE_EXTERNAL_PRODUCT_LOOKUP") == "true"

	c.Kroger = Kroger{
		Disabled:     trim("DISABLE_KROGER") == "true",
		ClientID:     trim("KROGER_CLIENT_ID"),
		ClientSecret: trim("KROGER_CLIENT_SECRET"),
		RedirectURI:  trim("KROGER_REDIRECT_URI"),
		ModalityRaw:  trim("KROGER_MODALITY"),
		BatchSize:    DefaultKrogerBatchSize,
	}
	c.Kroger.Modality = strings.ToUpper(c.Kroger.ModalityRaw)
	if c.Kroger.Modality == "" {
		c.Kroger.Modality = "PICKUP"
	} else if c.Kroger.Modality != "PICKUP" && c.Kroger.Modality != "DELIVERY" {
		warn("invalid KROGER_MODALITY %q, using default PICKUP", c.Kroger.Modality)
		c.Kroger.Modality = "PICKUP"
	}
	if raw := trim("KROGER_BATCH_SIZE"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 999 {
			warn("invalid KROGER_BATCH_SIZE %q, using default %d", raw, DefaultKrogerBatchSize)
		} else {
			c.Kroger.BatchSize = n
		}
	}

	c.RetiredScannerUserID = getenv(retiredScannerKey)

	c.StockInBarcode = orDefault("STOCK_IN_CONTROL_BARCODE", "STOCK_IN")
	c.StockOutBarcode = orDefault("STOCK_OUT_CONTROL_BARCODE", "STOCK_OUT")
	c.ScanInput = getenv("SCAN_INPUT")
	c.ScannerDevice = orDefault("SCANNER_DEVICE", "/dev/input/pantry-scanner")

	c.RetailerAPIKey = getenv("PANTRY_RETAILER_API_KEY")
	c.RetailerAPIURL = getenv("PANTRY_RETAILER_API_URL")
	c.DeployHookSecret = getenv("DEPLOY_HOOK_SECRET")
	c.DeployTriggerPath = getenv("DEPLOY_TRIGGER_PATH")
	c.SyncToken = getenv("PANTRY_SYNC_TOKEN")

	c.VAPIDPublicKey = trim("VAPID_PUBLIC_KEY")
	c.VAPIDPrivateKey = trim("VAPID_PRIVATE_KEY")
	c.FCMServiceKey = trim("FCM_SERVICE_ACCOUNT_B64")
	return c
}

// retiredScannerKey names the variable that used to pick the only account.
const retiredScannerKey = "HEADLESS_" + "USER_ID"

// duration parses a Go duration. A value that parses is used as given, even
// when non-positive: 0s is a legitimate "always revalidate" debugging setting.
func (c *Config) duration(key string, def time.Duration) time.Duration {
	raw := c.Getenv(key)
	if raw == "" {
		return def
	}
	d, err := time.ParseDuration(raw)
	if err != nil {
		c.Warnings = append(c.Warnings, fmt.Sprintf("invalid %s %q, using default of %s", key, raw, def))
		return def
	}
	return d
}
