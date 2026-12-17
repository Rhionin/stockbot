# Fly.io Setup & Rehearsal Checkpoint (2026-12-17 00:01 MST)

## Status at a glance

- **Scope approved by CJ so far:** `docs/ops/fly-cutover.md` sections 1–2 only (one-time Fly setup + rehearsal). **Hard limits still in force:** no section 3+, no production deploy, no DNS change, no `PANTRY_READ_ONLY`, no `FLY_DEPLOY_ENABLED`, no Pi config changes.
- **Production Pi (`stockbot.rhionin.com`, `pantry-pi`, `192.168.1.203`):** Untouched and healthy, serving `fe2bd758b3288e02a8c2647412c747f05e238408` (`v20261217-fe2bd75`, PR #975).
- **Section 1 (`stockbot-inventory`, production Fly app):** **DONE.**
  - App `stockbot-inventory` exists (`stockbot` was globally taken on Fly; PR #971 updated `fly.toml`, `infra/cloudflare`, and the runbook).
  - Volume `pantry_data` exists (`sjc`, 1 GB, `vol_ren3d7o279m6y8or`).
  - 25 secrets staged (`--stage`, not deployed), including `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `LITESTREAM_REPLICA_URL=s3://pantry-pi-backups/litestream/pantry`.
  - 0 machines running.
  - **Note for later cutover:** No public IP is allocated yet on `stockbot-inventory`.
- **Section 2 (`stockbot-inventory-rehearsal`, rehearsal Fly app):** **Deployed and running; stopped on HTTP check because no public IP was allocated.**
  - Backup fetched (`nightly/2026-12-16T103850Z.pantry.db.gz.age`), decrypted, `PRAGMA integrity_check` = `ok`, `stockbot-backup verify` = `ok` (`tables=67`, `rows=6173`, `migration=036_shopping_list_household_indexes.sql`). Restore drill skipped per CJ.
  - Uploaded `2850816` bytes to `pantry_data` (`vol_r703928n75jo6e34`), chowned `65532:65532`, holder machine destroyed by ID.
  - 19 rehearsal secrets staged (per CJ: dropped `VAPID_*`, `FCM_SERVICE_ACCOUNT_B64`, `KROGER_*`, `PANTRY_RETAILER_*`, `EMAIL_FROM`; set `DISABLE_KROGER=1`, `SENTRY_ENVIRONMENT=rehearsal`, `LITESTREAM_REPLICA_URL=s3://pantry-pi-backups/litestream/rehearsal`).
  - `fly deploy` succeeded with multi-arch `ghcr.io/rhionin/pantry:fe2bd758b3288e02a8c2647412c747f05e238408` (amd64 digest `sha256:83986fd537a9ed91250cea427d27ceb6f9629c38d72df1c4486e619c81519ede`). Machine `839747a737dee8` updated with `success`.
  - Stopped at `2 check rehearsal`: `fly deploy` printed `Your app is deployed with no public or Flycast IP address.`, so `curl https://stockbot-inventory-rehearsal.fly.dev/api/build` exited 6 (`Could not resolve host`).

## Leftovers that still need cleanup

- **Fly:** `stockbot-inventory-rehearsal` app, running machine `839747a737dee8`, volume `vol_r703928n75jo6e34`.
- **R2 (`pantry-pi-backups`):** `litestream/rehearsal/` prefix (verify and delete any objects).
- **Pi (`pantry-pi`):**
  - `/tmp/stockbot-backup-identity.txt` (`rhionin:rhionin`, mode `664` — world-readable copy of the age backup private key; remove promptly).
  - `/tmp/rehearsal/` (root `700`, decrypted `pantry.db`, manifest, encrypted snapshot).
  - `/tmp/fly-setup/` (root `700`), `/tmp/fly-rehearsal.toml`, `/tmp/fly-setup.log`, `/tmp/fly-setup-rehearsal.sh`.
- **Box (shared agent computer):** `/workspace/fly/fly-setup-rehearsal.sh` (`sha256 9520f77f89b83c8eacd9da44f19f3b353756b3648ceaebba8b91babd9a7919eb`).

## How to pick up right where we left off

Do not make any Fly or Pi changes without CJ's OK. Ask CJ which path he wants:

1. **Finish HTTP/log checks + clean up (recommended):**
   Stage a short root script on the Pi (no need to re-upload or re-deploy — machine `839747a737dee8` is already running) that runs as `rhionin` via `(cd /tmp && sudo -u rhionin -H /home/rhionin/.fly/bin/flyctl ...)`:
   - `fly ips allocate-v4 --shared --yes --app stockbot-inventory-rehearsal` (free shared IPv4)
   - `fly ips allocate-v6 --app stockbot-inventory-rehearsal` (free IPv6)
   - Wait for `stockbot-inventory-rehearsal.fly.dev` to resolve, then check:
     - `GET /api/build` (expect `fe2bd758`)
     - `GET /` (expect HTTP 200 and title)
     - `GET /api/auth/session` and `GET /api/items` (signed out)
     - Masked `fly logs --app stockbot-inventory-rehearsal --no-tail`
   - Clean up: `fly apps destroy stockbot-inventory-rehearsal --yes`, delete all objects under `litestream/rehearsal/` in R2 bucket `pantry-pi-backups` (using `/opt/pantry/secrets/backup/r2.env` via `python:3-alpine`, see `r2clean.py` in `/workspace/fly/fly-setup-rehearsal.sh`), and remove `/tmp/rehearsal`, `/tmp/stockbot-backup-identity.txt`, `/tmp/fly-setup`, `/tmp/fly-rehearsal.toml`.
   - Give CJ one bare copy-paste command: `sudo systemd-run --unit=fly-finish --collect bash -c 'bash /tmp/fly-finish-rehearsal.sh > /tmp/fly-finish.log 2>&1; chmod 644 /tmp/fly-finish.log'`.
2. **Cleanup only:** Skip the IP allocation and HTTP checks, and run only the destroy + R2 prefix delete + Pi `/tmp` cleanup above.

## Gotchas already solved (don't re-hit these)

- **Fly app name:** `stockbot` is taken globally; use `stockbot-inventory` and `stockbot-inventory-rehearsal`.
- **R2 credentials:** Live in `/opt/pantry/secrets/backup/r2.env` (`R2_BUCKET=pantry-pi-backups`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`), **not** `/opt/pantry/.env`.
- **`flyctl` user & cwd:** `/home/rhionin/.fly/bin/flyctl` with login in `/home/rhionin/.fly/config.yml` (`rhionin@gmail.com`). Always invoke via `(cd /tmp && sudo -u rhionin -H /home/rhionin/.fly/bin/flyctl ...)` so `flyctl` never tries to read `./fly.toml` inside a root-only directory. Pass readable `--config /tmp/fly-rehearsal.toml`.
- **`fly machine destroy`:** Takes **machine IDs**, not names (`holder`). Parse `Machine ID:` from `fly machine run` or query `fly machine list --app <app> --json` with `/usr/bin/python3`.
- **SFTP `put`:** Fails if `/data/pantry.db` already exists on the volume; clear `/data/pantry.db*` via `fly ssh console` before `put`.
- **Public IPs:** `fly apps create` + `fly deploy` allocates no public IP. Allocate free shared IPv4 (`--shared`) and IPv6 explicitly.
- **Multi-arch images:** PR #971 (closed #970) fixed CI so `ghcr.io/rhionin/pantry:<sha>`, `latest`, and `master` publish both `linux/amd64` and `linux/arm64` from `42922e6` onward.
- **Pi tools:** `pantrybot` has `docker` group, no `sudo`. Host has `/usr/bin/python3` and `awk`, lacks `age`, `sqlite3`, `aws`, `rclone` (use `python:3-alpine` and `stockbot-backup` in the pantry image).
- **CJ's terminal:** Breaks multi-line pastes — always give a single-line bare `sudo systemd-run --unit=... --collect ...` command.

## Simplified production cutover (~5 min downtime, when CJ approves later)

CJ asked about taking a few minutes of downtime (single-user app). When CJ separately approves cutover:
1. Pre-allocate shared IPv4 + IPv6 on `stockbot-inventory` and pre-issue the Fly TLS cert for `stockbot.rhionin.com`.
2. Stop the `pantry` container on the Pi (clean SQLite close; keep container/data stopped as instant rollback).
3. Upload `/data/pantry.db` to `stockbot-inventory`'s `pantry_data` volume via a holder machine (destroy holder by ID).
4. `fly deploy` on `stockbot-inventory` (volume and 25 secrets are already staged).
5. Flip `stockbot.rhionin.com` DNS in Cloudflare from the Pi tunnel to Fly.

## Other open infra item (unrelated)

- **PR #942 (Playwright 1.66 e2e image):** Queued waiting on someone with Actions write to dispatch `e2e-image.yml` on branch `cursor/e2e-runner-playwright-1-66-ce63`.