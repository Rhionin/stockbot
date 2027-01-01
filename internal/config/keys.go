package config

import "sort"

// loadedKeys are the variables Load reads itself.
var loadedKeys = []string{
	"DB_PATH", "SETUP_DIR", "PANTRY_READ_CONNS",
	"PRODUCT_CACHE_TTL", "PRODUCT_MISS_TTL", "DISABLE_EXTERNAL_PRODUCT_LOOKUP",
	"DISABLE_KROGER", "KROGER_CLIENT_ID", "KROGER_CLIENT_SECRET", "KROGER_REDIRECT_URI",
	"KROGER_MODALITY", "KROGER_BATCH_SIZE",
	"STOCK_IN_CONTROL_BARCODE", "STOCK_OUT_CONTROL_BARCODE", "SCAN_INPUT", "SCANNER_DEVICE",
	"PANTRY_RETAILER_API_KEY", "PANTRY_RETAILER_API_URL",
	"DEPLOY_HOOK_SECRET", "DEPLOY_TRIGGER_PATH", "PANTRY_SYNC_TOKEN",
	"VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "FCM_SERVICE_ACCOUNT_B64",
}

// delegatedKeys are read through Config.Getenv by packages that parse their
// own settings, or by the other commands in this repo.
var delegatedKeys = []string{
	// internal/app RuntimeConfig
	"APP_BASE_URL", "APP_NAME", "SESSION_COOKIE_NAME", "COOKIE_DOMAIN", "EMAIL_FROM",
	"EXPO_MIN_VERSION", "PUBLIC_HOST", "ADDR", "LAN_LISTEN_ADDR",
	// internal/push
	"VAPID_SUBJECT", "LEGACY_PUBLIC_HOST",
	// internal/server hosting and Sentry
	"PANTRY_HOST", "FLY_APP_NAME", "PANTRY_READ_ONLY",
	"SENTRY_DSN", "SENTRY_ENVIRONMENT", "SENTRY_TUNNEL_PROJECT_IDS", "SENTRY_TUNNEL_PUBLIC_KEYS",
	"SENTRY_TRACES_SAMPLE_RATE", "SENTRY_BROWSER_DSN", "SENTRY_BROWSER_TRACES_SAMPLE_RATE",
	// internal/product contribution
	"PRODUCT_OPENER_USER_ID", "PRODUCT_OPENER_PASSWORD",
	// cmd/grocy-sync
	"GROCY_URL", "GROCY_API_KEY", "GROCY_SYNC_INTERVAL", "GROCY_SYNC_MAP", "PANTRY_URL",
	// stockbot-backup and the server's nightly backup (cmd/server/nightly.go)
	"BACKUP_AGE_RECIPIENT", "BACKUP_NIGHTLY_UTC_TIME",
	"R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT",
}

// Keys lists every environment variable the server and its sibling commands
// read, sorted.
func Keys() []string {
	keys := append(append([]string{}, loadedKeys...), delegatedKeys...)
	sort.Strings(keys)
	return keys
}
