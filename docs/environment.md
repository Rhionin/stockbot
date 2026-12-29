# Environment variables

Every environment variable the Go server, hub, Grocy sync and backup programs read. A Go test (`TestEveryEnvVarIsInReference` in `internal/config`) parses the source and fails when a variable is read but missing from this page, so add a row here with the code that reads it.

Never put a real value in this file. "Secret" means keep it out of logs, chat and commits; on the Pi these live in `/opt/pantry/.env`, mode `0600`. Setup and deploy details are in [deploy/README.md](../deploy/README.md). The shell scripts and the watch-worker read their own variables, which are not listed here.

## Server

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `ADDR` | `:8080` | no | Listen address inside the container, `host:port`. A disabled value falls back to `LAN_LISTEN_ADDR` |
| `LAN_LISTEN_ADDR` | empty | no | Listen address used when `ADDR` is empty or disabled |
| `PUBLIC_HOST` | empty | no | Public hostname, no scheme. Empty keeps the install LAN-only |
| `LEGACY_PUBLIC_HOST` | empty | no | Previous public hostname. Push subscriptions from it are dropped |
| `APP_BASE_URL` | `https://stockbot.rhionin.com` | no | Public origin with no path. Must match `PUBLIC_HOST` when both are set. The hub also reads it as its server URL |
| `APP_NAME` | `Stockbot` | no | Product name for titles and alerts |
| `SESSION_COOKIE_NAME` | `__Host-stockbot_session` | no | Session cookie name. The `__Host-` prefix is dropped when `COOKIE_DOMAIN` is set |
| `COOKIE_DOMAIN` | empty (host-only cookie) | no | Parent domain the session cookie is shared across |
| `EMAIL_FROM` | empty | no | Sender address for the mailer. Empty sends nothing |
| `EXPO_MIN_VERSION` | `1.0.0` | no | Oldest Expo app build the server accepts |
| `PANTRY_HOST` | empty | no | `fly` turns on Fly.io hosting mode (public-facing hardening) |
| `FLY_APP_NAME` | empty | no | Set by Fly.io itself. Any value turns on Fly hosting mode |
| `PANTRY_READ_ONLY` | off | no | `1`, `true`, `yes` or `on` makes every write answer 503, so a database copy stays final |
| `PANTRY_SYNC_TOKEN` | empty | yes | Bearer token the Grocy sync uses against the server. Empty leaves the sync API off |
| `PANTRY_RETAILER_API_KEY` | empty | yes | Key for the retailer API |
| `PANTRY_RETAILER_API_URL` | empty | no | Base URL for the retailer API |

## Database and backup

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `DB_PATH` | `pantry.db` | no | SQLite database file |
| `SETUP_DIR` | `/run/setup` | no | Directory holding one-time setup files |
| `PANTRY_READ_CONNS` | `4` | no | Size of the read-only connection pool. Clamped to 1–16. A value that is not a number uses the default |
| `BACKUP_AGE_RECIPIENT` | empty | no | age public key backups are encrypted to. It is a public key, not a secret. On the server, empty keeps the nightly backup off |
| `BACKUP_NIGHTLY_UTC_TIME` | `10:30` | no | Time of day (UTC, `HH:MM`) the server takes its nightly encrypted backup. A malformed value logs a warning and uses the default |
| `R2_ACCOUNT_ID` | empty | no | Cloudflare account that owns the backup bucket. The server's nightly backup and Litestream (`deploy/entrypoint.sh`) read it |
| `R2_ACCESS_KEY_ID` | empty | yes | R2 access key for the nightly backup and Litestream |
| `R2_SECRET_ACCESS_KEY` | empty | yes | R2 secret key for the nightly backup and Litestream |
| `R2_BUCKET` | `pantry-pi-backups` | no | Bucket the nightly backup writes `nightly/` objects to |
| `R2_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` | no | Overrides the S3 endpoint, for tests |

The `stockbot-backup` program reads the same `R2_*` names from a 0400 settings file instead of the environment, plus `HC_BACKUP_RUN_URL`, `BACKUP_INCLUDE_SECRETS` and `BACKUP_SECRETS_PATHS`.

## Product lookup and cache

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `PRODUCT_CACHE_TTL` | `720h` (30 days) | no | How long a found product is cached. Go duration; `0s` always revalidates |
| `PRODUCT_MISS_TTL` | `168h` (7 days) | no | How long a not-found barcode is cached. Go duration |
| `DISABLE_EXTERNAL_PRODUCT_LOOKUP` | off | no | `true` stops lookups and contributions to outside product databases |
| `PRODUCT_OPENER_USER_ID` | empty | no | Account name for contributing products to Open Food Facts-style databases |
| `PRODUCT_OPENER_PASSWORD` | empty | yes | Password for that account |

## Kroger

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `DISABLE_KROGER` | off | no | `true` turns the Kroger integration off |
| `KROGER_CLIENT_ID` | empty | no | Kroger API client id |
| `KROGER_CLIENT_SECRET` | empty | yes | Kroger API client secret |
| `KROGER_REDIRECT_URI` | empty | no | OAuth redirect address registered with Kroger |
| `KROGER_MODALITY` | `PICKUP` | no | `PICKUP` or `DELIVERY`. Anything else warns and uses `PICKUP` |
| `KROGER_BATCH_SIZE` | `50` | no | Items per Kroger request, 1–999. Anything else warns and uses `50` |

## Scanner

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `SCAN_INPUT` | empty | no | Where the server reads scans from. See [deploy/scan-input.md](../deploy/scan-input.md) |
| `SCANNER_DEVICE` | `/dev/input/pantry-scanner` | no | Barcode scanner device path |
| `STOCK_IN_CONTROL_BARCODE` | `STOCK_IN` | no | Barcode that switches scanning to stock-in |
| `STOCK_OUT_CONTROL_BARCODE` | `STOCK_OUT` | no | Barcode that switches scanning to stock-out |

## Push

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `VAPID_PUBLIC_KEY` | generated by setup | no | Public half of the Web Push identity |
| `VAPID_PRIVATE_KEY` | generated by setup | yes | Private half of the Web Push identity |
| `VAPID_SUBJECT` | generated by setup | no | Contact on each push, `mailto:` or `https:` |
| `FCM_SERVICE_ACCOUNT_B64` | empty | yes | Base64 Firebase service account key for Android alerts. Empty leaves Android alerts off |

## Sentry

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `SENTRY_DSN` | empty | yes | Error reporting address. Empty keeps reporting off |
| `SENTRY_ENVIRONMENT` | `production` when the DSN is set | no | Label sent with errors |
| `SENTRY_BROWSER_DSN` | same as `SENTRY_DSN` | yes | Separate DSN for the browser app |
| `SENTRY_TRACES_SAMPLE_RATE` | `1` | no | Server trace sampling, 0–1. Out-of-range values use the default |
| `SENTRY_BROWSER_TRACES_SAMPLE_RATE` | `1` | no | Browser trace sampling, 0–1 |
| `SENTRY_TUNNEL_PROJECT_IDS` | empty | no | Comma-separated project ids the browser tunnel accepts |
| `SENTRY_TUNNEL_PUBLIC_KEYS` | empty | no | Comma-separated public keys the browser tunnel accepts |

## Deploy hook

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `DEPLOY_HOOK_SECRET` | empty | yes | Shared secret that authorizes the deploy webhook. Empty leaves the hook off |
| `DEPLOY_TRIGGER_PATH` | empty | no | File the hook touches to start an update |

## Hub

The hub is a separate binary on the scanner Pi. Each variable is the default of the flag of a similar name.

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `HUB_STATE` | `/var/lib/stockbot-hub/state.json` | yes | Credentials file (mode 0600) |
| `HUB_BUFFER` | `/var/lib/stockbot-hub/buffer.sqlite` | no | Offline scan buffer |
| `HUB_NAME` | `Hub` | no | Name shown for this hub |
| `HUB_VERSION` | `s12` | no | Hub version reported to the server |
| `HUB_RELEASE_PUBKEY` | empty | no | Ed25519 public key (or a file holding it) that signed updates must match |
| `HUB_RELEASE_ROOT` | `/opt/stockbot-hub` | no | Directory for signed updates |
| `HUB_SCANNER_DEVICE` | empty (read standard input) | no | evdev barcode scanner to read |

## Grocy sync

A separate binary (`cmd/grocy-sync`).

| Variable | Default | Secret | What it does |
|----------|---------|--------|--------------|
| `PANTRY_URL` | `http://pantry:8080` | no | Stockbot server address |
| `GROCY_URL` | empty | no | Grocy address |
| `GROCY_API_KEY` | empty | yes | Grocy API key |
| `GROCY_SYNC_INTERVAL` | `5m` | no | Go duration between syncs. A bad or non-positive value uses the default |
| `GROCY_SYNC_MAP` | `/data/map.db` | no | Mapping database path |

`PANTRY_SYNC_TOKEN` (see Server) is the token this binary sends.
