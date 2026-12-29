# Moving the server from the Pi to Fly.io

Plan: "Stockbot: moving the server off the Pi". The Pi keeps scanning (hub mode). Nothing here has run against production. Do the rehearsal first, then the cutover only after CJ says go.

Run every step on the Pi as the deploy user, in `/opt/pantry`. No step prints a secret: never `cat`, `echo` or `set -x` the `.env` file or the token, and keep commands that read them out of chat.

```bash
export APP=stockbot-inventory REGION=sjc IMAGE=ghcr.io/rhionin/pantry:<sha>   # sha of the image to run
test -n "$FLY_API_TOKEN" && echo "token present"                     # prints only that line
```

## 0. GitHub Actions

- Run **Fly and Cloudflare preflight** (Actions tab, master) first. It must print `preflight ok: fly, cloudflare-dns`.
- Release deploys to Fly after the image publishes on master, only while the repo variable `FLY_DEPLOY_ENABLED` is `true` (leave it unset until the cutover step that needs it). The Pi deploy hook keeps running beside it. The log line `Fly deploy finished for <sha>` marks a finished deploy.
- Roll the app back with **Fly rollback**: run it from master with the full sha of an earlier image (`ghcr.io/rhionin/pantry:<sha>`). Rolling DNS back is **DNS apply** with `target` = `tunnel`.
- **DNS apply** with `target` = `fly` is the "DNS switch" in section 3. It reads the repo variables listed in `infra/cloudflare/README.md`.

## 1. One-time setup

```bash
fly apps create "$APP"
fly volumes create pantry_data --app "$APP" --region "$REGION" --size 1 --yes
```

Secrets. The filter keeps only the names the server and the entrypoint read; every other line of `.env` (Cloudflare tunnel token, ACME email, host paths) is dropped. `fly secrets import` prints names, not values.

```bash
KEEP='^(PANTRY_SESSION_SECRET|DEPLOY_HOOK_SECRET|PANTRY_SYNC_TOKEN|PANTRY_RETAILER_API_KEY|PANTRY_RETAILER_API_URL|PRODUCT_OPENER_USER_ID|PRODUCT_OPENER_PASSWORD|VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|VAPID_SUBJECT|FCM_SERVICE_ACCOUNT_B64|SENTRY_DSN|SENTRY_ENVIRONMENT|SENTRY_TUNNEL_PROJECT_IDS|SENTRY_TUNNEL_PUBLIC_KEYS|SENTRY_BROWSER_DSN|SENTRY_TRACES_SAMPLE_RATE|SENTRY_BROWSER_TRACES_SAMPLE_RATE|KROGER_CLIENT_ID|KROGER_CLIENT_SECRET|KROGER_REDIRECT_URI|KROGER_MODALITY|DISABLE_KROGER|DISABLE_EXTERNAL_PRODUCT_LOOKUP|APP_NAME|SESSION_COOKIE_NAME|COOKIE_DOMAIN|EMAIL_FROM|EXPO_MIN_VERSION|LEGACY_PUBLIC_HOST|R2_ACCOUNT_ID|R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY)='
{
  grep -E "$KEEP" /opt/pantry/.env
  # The replica lives beside the nightly backups, under its own prefix.
  bucket=$(sed -n 's/^R2_BUCKET=//p' /opt/pantry/.env | tr -d "\"'")
  echo "LITESTREAM_REPLICA_URL=s3://${bucket}/litestream/pantry"
} | fly secrets import --app "$APP" --stage
```

`fly.toml` already sets `PANTRY_HOST=fly`, `APP_BASE_URL`, `PUBLIC_HOST`, `ADDR`, `DB_PATH` and `SETUP_DIR`. Names the server reads that the filter leaves out on purpose: `HOST_PORT`, `SCANNER_*`, `SCAN_INPUT`, `HEADLESS_USER_ID` and `DEPLOY_TRIGGER_PATH` (Pi-only), and the `BACKUP_*` names (the nightly backup stays on the Pi).

## 2. Rehearsal

Uses a throwaway app, a copy of last night's backup, and its own replica prefix, so nothing touches production data or the production replica.

```bash
export REH=stockbot-inventory-rehearsal
mkdir -p /tmp/rehearsal && cd /tmp/rehearsal
```

1. Restore last night's backup. Fetch the newest object and its manifest from R2 (the same object the restore drill uses), decrypt it with the age identity file CJ keeps on the Pi (a path, never its contents):

   ```bash
   age -d -i "$AGE_IDENTITY_FILE" < snapshot.pantry.db.gz.age | gunzip > pantry.db
   sqlite3 pantry.db 'PRAGMA integrity_check;'          # must print ok
   ```

   Confirm the same object passes `bash /opt/pantry/deploy/backup/restore-drill.sh --identity "$AGE_IDENTITY_FILE" --file ... --manifest-file ...`.
2. Create the app and volume, then a holding machine (no server) so the file can be placed first:

   ```bash
   fly apps create "$REH"
   fly volumes create pantry_data --app "$REH" --region "$REGION" --size 1 --yes
   fly machine run "$IMAGE" --app "$REH" --region "$REGION" --volume pantry_data:/data \
     --entrypoint "/bin/busybox sleep 3600" --name holder
   fly ssh sftp shell --app "$REH" <<< 'put pantry.db /data/pantry.db'
   fly ssh console --app "$REH" -C "/bin/busybox chown -R 65532:65532 /data"
   fly machine destroy holder --app "$REH" --force
   ```
3. Secrets: the same filter as above with `--app "$REH"`, but with `LITESTREAM_REPLICA_URL=s3://<bucket>/litestream/rehearsal`. Then deploy with this repo's `fly.toml` and a different app and base URL:

   ```bash
   fly deploy --app "$REH" --image "$IMAGE" --ha=false --config /opt/pantry/fly.toml \
     --env APP_BASE_URL="https://$REH.fly.dev" --env PUBLIC_HOST="$REH.fly.dev"
   curl -fsS "https://$REH.fly.dev/api/build"
   ```
4. Run the end-to-end suite against it (from a checkout of the same commit):

   ```bash
   cd frontend && E2E_BASE_URL="https://$REH.fly.dev" npx playwright test
   ```
5. Destroy it, and delete the rehearsal replica prefix:

   ```bash
   fly apps destroy "$REH" --yes
   ```

## 3. Cutover

Tell CJ before step 1. The Pi takes no scans or edits from step 1 until step 5.

1. **Read-only on the Pi.** Add `PANTRY_READ_ONLY=1` to the pantry service and recreate it. Writes now answer "Stockbot is moving to a new home. Changes are paused for a few minutes." The USB scan listener is paused too, and hubs queue scans.

   ```bash
   cd /opt/pantry && echo 'PANTRY_READ_ONLY=1' >> .env && docker compose up -d pantry
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8080/api/products   # 503
   ```
2. **Final copy.** A consistent copy, then onto the volume through a holding machine (as in the rehearsal, with the production app and `$IMAGE`):

   ```bash
   sudo sqlite3 "$(docker volume inspect pantry-data -f '{{.Mountpoint}}')/pantry.db" ".backup '/tmp/final.db'"
   sqlite3 /tmp/final.db 'PRAGMA integrity_check;'                      # ok
   fly machine run "$IMAGE" --app "$APP" --region "$REGION" --volume pantry_data:/data \
     --entrypoint "/bin/busybox sleep 3600" --name holder
   fly ssh sftp shell --app "$APP" <<< 'put /tmp/final.db /data/pantry.db'
   fly ssh console --app "$APP" -C "/bin/busybox chown -R 65532:65532 /data"
   fly machine destroy holder --app "$APP" --force
   shred -u /tmp/final.db
   ```
3. **Start.**

   ```bash
   fly deploy --app "$APP" --image "$IMAGE" --ha=false
   fly status --app "$APP"
   ```
4. **Checks** (against `https://$APP.fly.dev`, before DNS moves):
   - `curl -fsS https://$APP.fly.dev/api/build` returns the expected commit.
   - Sign in with a real account in a browser.
   - A scan through the hub: pair or reuse the Pi hub (section "Hub mode" in `deploy/README.md`), scan one item, see it in the app, then take it out again.
   - Sentry traffic: open the app and confirm a page-load event arrives in Sentry.
   - A test push from the app's notification settings reaches a phone.
   - `fly logs --app "$APP"` shows `litestream` replicating and no errors.
5. **DNS switch**: flip the variable from the DNS issue, so `stockbot.rhionin.com` points at Fly.
6. **Verify** on `https://stockbot.rhionin.com`: `/api/build`, sign-in, one scan through the hub, and that a write succeeds (this is the first write anywhere).
7. **Clear read-only only on rollback** (below). On success, leave it on the Pi: its database is now stale and must not take writes.

## 4. Rollback (within the week)

1. Flip DNS back.
2. Copy anything written on Fly back, if there were writes. Freeze Fly first, then restore its replica with the image's own Litestream (R2 names come from `.env` and are not printed):

   ```bash
   fly secrets set PANTRY_READ_ONLY=1 --app "$APP"
   sleep 20
   docker run --rm --env-file /opt/pantry/.env -v /tmp/back:/out --entrypoint /bin/busybox "$IMAGE" sh -c '
     export LITESTREAM_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" LITESTREAM_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
     printf "dbs:\n  - path: /out/pantry.db\n    replicas:\n      - url: s3://%s/litestream/pantry\n        endpoint: https://%s.r2.cloudflarestorage.com\n" "$R2_BUCKET" "$R2_ACCOUNT_ID" > /tmp/ls.yml
     /usr/local/bin/litestream restore -config /tmp/ls.yml /out/pantry.db'
   sqlite3 /tmp/back/pantry.db 'PRAGMA integrity_check;'                # ok
   ```

   Stop the pantry container, replace the Pi's `pantry.db` with `/tmp/back/pantry.db` as uid 65532 (remove `-wal`, `-shm`, `-journal` beside it), and start it.
3. Clear read-only: delete the `PANTRY_READ_ONLY` line from `/opt/pantry/.env`, then `docker compose up -d pantry`.
4. Check `/api/build` and sign in.

## 5. Retire (one week after, if nothing needed rollback)

```bash
cd /opt/pantry
docker compose --profile tunnel --profile public stop pantry caddy-tunnel caddy
docker compose --profile tunnel --profile public rm -f pantry caddy-tunnel caddy
docker compose -f docker-compose.hub.yml up -d      # hub mode stays
```

**Never stop or remove `pantry-cloudflared`.** It carries `ssh.rhionin.com`, so removing it cuts off `ssh pantry-pi`.

Keep the `pantry-data` volume for a month before removing it. Nightly backups now run on Fly (see "Nightly backups on Fly" in `deploy/backup/README.md`); `pantry-backup.timer` stays disabled on the Pi, so don't re-enable it.

Then remove the deploy hook in one pull request (CJ's decision, 2026-12-17). It only kept the Pi's rollback copy current, and since the cutover every release's first post lands on Fly and gets a 500. `pantry-update.sh` does not manage the hub. Update it with `deploy/hub-update.sh` (pulls and recreates only `pantry-hub`, no sudo, then waits for the healthcheck). To run it on a schedule, use an optional user-level timer; this is documented in `deploy/README.md` and is not installed by anything.

- `.github/workflows/ci.yml`: the "Ask the Stockbot host to deploy" step. This is a workflow change, so CJ merges it.
- The server side: the `POST /api/deploy-hook` route, `internal/deployhook`, the `DEPLOY_HOOK_SECRET` and `DEPLOY_TRIGGER_PATH` settings, and their tests.
- `.github/workflows/ci.yml`: also the `bash deploy/check-deploy-hook.sh` step (~line 208), which fails once the script is deleted. `.github/workflows/release.yml`: the `DEPLOY_HOOK_SECRET` comment (~line 16).
- The Pi side: `deploy/systemd/pantry-update.path` and the places `pantry-update.sh` lists it (install and validate tables), the deploy-trigger handling in `pantry-update.sh` and `deploy/setup.sh`, and `deploy/check-deploy-hook.sh`.
- **Keep the shared lock.** `deploy/systemd/pantry-backup.sh` creates `${PANTRY_DIR}/deploy-trigger/`, chowns it and locks `deploy-trigger/.lock`; `pantry-update.sh` takes the same lock. Removing the directory handling on one side breaks the backup/update mutual exclusion. Leave the lock where it is, or move it to a new path in both scripts in the same change.
- Tests and checks: `deploy/pantry_update_test.sh`, `deploy/setup_apply_test.sh`, `deploy/host_setup_transaction_test.sh`, `deploy/backup/pantry-backup_test.sh`, `deploy/check-publish-modes.sh`, `scripts/fly_workflows_test.py` and `scripts/check-stockbot-names.sh`.
- Config and routing: `deploy/.env.example`, `deploy/docker-compose.yml`, `deploy/Caddyfile` and `deploy/Caddyfile.tunnel`, where they route or pass the hook.
- Docs: `docs/design/api-contract.md`, `docs/api/errors.md`, `deploy/README.md`, `deploy/ACCEPTANCE.md`, `deploy/backup/README.md`.
- Finish with a repo-wide search for `deploy-hook|DEPLOY_HOOK|DEPLOY_TRIGGER|deploy-trigger|check-deploy-hook`. Only the backup/update lock may remain; the file list above can go stale, the search cannot.
- The `DEPLOY_HOOK_SECRET` repo secret and Fly secret: CJ deletes these after the merge.
