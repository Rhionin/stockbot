# Android push notifications through FCM: plan

- Status: Part A is done. grokbot did the Firebase setup, and the Network Engineer agent installed the server key on the Pi. Parts B–D are implemented on this branch and wait for review and a deploy. See [As built](#as-built) for where the code differs from the plan.
- Date: 2026-12-08, setup record added 2026-12-11
- Asked for by: CJ
- Builds on: [ADR-006](adr-006-android-webview-host.md) (the APK is a WebView host for the web app)

## Goal

Scan alerts should reach the Android app (the sideloaded APK) while the app is closed. Today, to get them on a phone, CJ has to keep a mobile browser tab open.

## Where things stand

- The server already sends scan alerts as standard Web Push. `internal/push` waits out the quiet period for each batch, skips scans that are already confirmed, re-arms after a restart, and deletes subscriptions the push service rejects with 404 or 410. Operator notes use the same sender (`NotifyOperators`).
- The web app subscribes through its service worker (`frontend/public/sw.js`, `frontend/src/components/queue/pushAlerts.ts`), controlled by the Settings switch (`ScanAlertSetting.tsx`).
- The APK (`android-shell/src/App.tsx`) shows `https://stockbot.rhionin.com` in a `react-native-webview`. Android's WebView has no Push API and no `Notification` object, so in the APK the web app's subscribe step finds nothing and the switch reads "This browser cannot show notifications."

So the server's work is to add a second way of delivering. Everything that decides *when* to alert stays as it is.

## Decisions

1. **Use FCM directly, not Expo's push service.** The server calls the FCM HTTP v1 API with a Firebase service account. The shell gets the raw device token with `getDevicePushTokenAsync()`. Nothing passes through a third-party relay, and there's no Expo account to manage.
2. **Store FCM tokens in the existing `push_subscriptions` table**, marked with a new `kind` column. Household scoping, user and device replacement, operator lists, and the deletes that already run on sign-out, retirement and purge (`internal/auth/lifecycle.go`, `households.go`, purge) then cover FCM rows with no extra code.
3. **The web app keeps the switch and the API calls.** The shell only does what needs native code: the permission prompt, the token, showing the notification, and handling a tap. The web app saves the token itself, so its session cookie and household scope apply (the WebView runs with `sharedCookiesEnabled`).
4. **Send notification messages, not data-only ones.** Android shows a notification message even after the app has been killed. Data-only messages depend on a JavaScript handler that Android may never start.
5. **Keep the service account key and `google-services.json` out of git.** The repository is public. The service account key can send to every token, so it must never be committed or posted in an issue, a PR or a CI log. Firebase treats `google-services.json` as non-secret, but in a public repo it goes in a CI secret anyway, so its API key isn't published.

---

## Part A: Firebase setup (for grokbot, using its Firebase connector)

The Claude session that wrote this plan could not see grokbot's Firebase connector. Nothing about it was in this repository, its issues or PRs, or the connectors and sessions Claude could reach. So **step A0 comes first**: grokbot checks what its connector can do and writes that down here. The later steps each say what to hand back to CJ if the connector can't do it.

### A0. Check the connector's capabilities

Fill in this table on the plan's branch before starting. Use a plain yes or no for each row, plus a note if the answer is partial.

| Capability | Connector can do it? | Notes |
|---|---|---|
| List or create Firebase projects | | |
| Add Firebase to an existing Google Cloud project | | |
| Enable a Google Cloud API (`fcm.googleapis.com`) | | |
| Register an Android app in a project | | |
| Download an app's `google-services.json` | | |
| Create a service account and grant an IAM role | | |
| Create a service account JSON key | | |
| Send a test FCM message to a device token | | |
| Write a GitHub Actions secret on `Rhionin/stockbot` | | |

If a row is no, leave that step for CJ in the Firebase console and say so in the setup record (A7).

### A1. Project

Create a Firebase project named `stockbot`, or add Firebase to an existing Google Cloud project if CJ already has one for Stockbot. **Leave Google Analytics off**: push doesn't need it, and it adds data collection the app doesn't have now.

### A2. Messaging API

Make sure the **Firebase Cloud Messaging API (V1)** (`fcm.googleapis.com`) is enabled on the project. The legacy API isn't needed.

### A3. Android app

Register an Android app with:

- package name `app.stockbot` (from `android-shell/app.config.js`; it has to match exactly)
- nickname `Stockbot Android`

FCM doesn't need a SHA-1 fingerprint, so leave it blank. The APK is debug-signed (ADR-006).

### A4. Client config

Download `google-services.json` for that app.

- If the connector can write GitHub secrets: store it base64-encoded as the Actions secret `ANDROID_GOOGLE_SERVICES_JSON_B64` on `Rhionin/stockbot`.
- If not: hand it to CJ privately to add as that secret.

Either way, don't commit it.

### A5. Sending identity (least privilege)

Don't use the default `firebase-adminsdk-*` service account, which has broad admin roles. Instead:

- Create a service account `stockbot-push` in the project.
- Grant it only **Firebase Cloud Messaging API Admin** (`roles/firebasecloudmessaging.admin`).
- Create one JSON key for it.

If the organization policy `iam.disableServiceAccountKeyCreation` blocks the key, say so in the setup record and stop. CJ decides from there.

The key goes **only to CJ**, to be put on the Pi as `FCM_SERVICE_ACCOUNT_B64` (base64 of the JSON) in `${PANTRY_DIR}/.env`, next to the VAPID keys. Don't paste it into an issue, a PR, a commit or a log.

### A6. Smoke test (after Part C ships)

Once an APK built with the secret is installed and the switch is on, the server logs a line like `scan alerts: push to fcm returned 200` for each scan batch. If the connector can send a test message, also send one to the token from the shell's debug output. That checks Firebase separately from the server.

### A7. Setup record

grokbot reported these results on 2026-12-11; CJ passed them on. It didn't fill in the A0 table, so this record shows only what was reported.

- Firebase project ID: `stockbot-fcm`
- Android app: registered with package `app.stockbot`
- Project number (sender ID): not reported. It's in `google-services.json` (`project_info.project_number`), so the build doesn't need it separately.
- Android app ID: not reported. Also in `google-services.json` (`client[].client_info.mobilesdk_app_id`).
- Service account email: `stockbot-push@stockbot-fcm.iam.gserviceaccount.com`. The Network Engineer agent read it from the key on 2026-12-11.
- `google-services.json`: stored as the GitHub Actions secret `ANDROID_GOOGLE_SERVICES_JSON_B64`, as A4 asked. Part C's workflow step reads this name.
- Server key: in CJ's 1Password, and **installed on the Pi** on 2026-12-11 (with CJ's approval) as `FCM_SERVICE_ACCOUNT_B64` in `/opt/pantry/.env`. There's one line for it, the file is still `root:root 600`, and the key decodes to project `stockbot-fcm`. The old `.env` is backed up at `/opt/pantry/.env.bak-fcm`; delete that once push works. No containers were restarted.
- What the implementation PR has to do for the key to take effect: add `FCM_SERVICE_ACCOUNT_B64: ${FCM_SERVICE_ACCOUNT_B64:-}` to the server service in `deploy/docker-compose.yml`, and add `FCM_SERVICE_ACCOUNT_B64=` to `deploy/.env.example`. The Pi's setup script adds a key only when it's missing, so it won't overwrite the installed value. After the deploy, the Network Engineer agent checks the startup log for the line saying FCM is configured. To roll back, delete the line from `.env` and recreate the server container.
- Migration number: `034` was still free on 2026-12-11. Master's last migration is `033_device_diagnostics.sql`, and no open PR or other branch adds `034` or higher. Check again just before Part B is committed, and take the next free number if `034` is gone.

---

## Part B: Server (Go)

### Schema

Migration `internal/app/migrations/034_push_subscription_kind.sql` adds the following. First check that `034` is still free; see the A7 setup record.

- `kind TEXT NOT NULL DEFAULT 'webpush'` to `push_subscriptions`

An FCM row stores its token in `endpoint` (still the primary key) and empty strings in `p256dh` and `auth`. Check `internal/tenant/sqlcheck.go` and `internal/app/migrate_test.go` for anything that lists the table's columns.

### Model and validation (`internal/push/subscription.go`)

- `Subscription` gets `Kind string` (`webpush` or `fcm`, empty read as `webpush`).
- `Problem()` branches on kind. Web Push keeps today's rules. FCM requires a token of 1–4096 characters with no whitespace and no `/` or `:`, and empty keys.
- `Save`, `List` and `ListOperator` read and write `kind`.

### Config (`internal/push/config.go`)

- `ConfigFromEnv` also reads `FCM_SERVICE_ACCOUNT_B64`. Decode it once at startup, parse `project_id`, `client_email` and `private_key`, and log one line saying whether FCM is configured. Never log the key.
- Add `FCMConfigured()`. `CanSend()` becomes true when Web Push **or** FCM can send, so `Listen` starts when only FCM is set up.
- For tests, add two hooks like the existing `Post`: `FCMEndpoint` (base URL) and `FCMToken` (returns an access token). Production leaves both empty.

### Sending (`internal/push/send.go`, new `fcm.go`)

- `deliver` branches on `sub.Kind`. It skips rows whose kind has no configured sender (no error, one log line per batch).
- To get an access token, use `golang.org/x/oauth2/google` (`CredentialsFromJSON` with scope `https://www.googleapis.com/auth/firebase.messaging`). Its token source caches and refreshes. This adds `golang.org/x/oauth2`. Don't pull in `firebase.google.com/go`, which is much larger than this needs.
- Send `POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send` with:
  - `message.token`
  - `message.notification.title` and `.body` from the same `Notice` fields `pushPayloadFor` uses, with the same `AppName` fallback
  - `message.data.url`: the same review URL the service worker opens, carrying `?scanAlert=stock_in|stock_out`
  - `message.android`:
    - `priority: "HIGH"`
    - `ttl: "86400s"`, to match `pushTTL`
    - `collapse_key` and `notification.tag`: the notice's tag, so a later alert for the same batch replaces the earlier one
    - `notification.channel_id: "scan-alerts"`
- Map responses as follows:
  - **404 `UNREGISTERED`**, or **400 `INVALID_ARGUMENT`** whose details name the token: delete the row. This is the FCM equivalent of today's 404/410.
  - **401 / 403**: log one configuration error and keep the row.
  - **429 / 5xx**: log and keep the row. No retry in v1. The next batch tries again.
- Log the kind (`fcm`) instead of an endpoint host. Never log tokens.

### API (`internal/server/handler_push.go`)

- `POST /api/push/subscriptions` accepts `kind: "fcm"` with `token` and `deviceId`.
  - When FCM isn't configured, it returns 400 with the existing "Background scan alerts are not set up on this pantry yet."
  - `userId` and `deviceId` keep today's replace-older-endpoints behaviour.
- `DELETE /api/push/subscriptions` accepts `{ token }` as well as `{ endpoint }`.
- `GET /api/push/vapid-public-key` adds `fcm: boolean`, so the web app can tell "not set up on this pantry" apart from a phone problem.
- Update the request and response types in `shared/` and the push section of `docs/design/api-contract.md`.

### Deploy

- `deploy/.env.example`: document `FCM_SERVICE_ACCOUNT_B64` under the VAPID block. It's a secret: never commit it.
- `deploy/docker-compose.yml`: pass `FCM_SERVICE_ACCOUNT_B64: ${FCM_SERVICE_ACCOUNT_B64:-}` through.
- `deploy/README.md`: a short "Android notifications" paragraph that points to this plan.
- `setup.sh` doesn't generate this one (unlike VAPID). It comes from Firebase.

### Go tests (follow root `AGENTS.md`)

- **Handler:**
  - An FCM save succeeds when FCM is configured.
  - A save is refused when FCM isn't configured. Lock it with a fixture where everything else is valid, and assert that no row was stored.
  - A malformed token gets the user-facing 400.
  - A delete by token removes the row.
- **Sender, against an `httptest` fake FCM endpoint plus the token hook:**
  - The request body has the right title, body, `data.url`, tag and channel.
  - `UNREGISTERED` deletes that row and only that row.
  - A 5xx keeps the row.
  - A household with one Web Push and one FCM row gets both deliveries.
  - With only FCM configured, `Listen` still starts and delivers.
  - Operator notes reach FCM rows with names cleared.
- **Existing removal paths:** sign-out, retirement and purge delete FCM rows too. Add an FCM row to an existing test for each.
- Run `./scripts/test-coverage.sh`, and commit the threshold bump if it rises.

---

## Part C: Android shell (`android-shell/`)

### Dependencies and config

- `npx expo install expo-notifications`, so the version matches Expo SDK 58.
- `app.config.js`:
  - Set `android.googleServicesFile: './google-services.json'` only when that file exists (`fs.existsSync`). Local builds and fork PRs without the secret still build, just without push.
  - Add the `expo-notifications` plugin with a monochrome small icon (`assets/notification-icon.png`, white on transparent) and the app's accent colour from the theme.
  - The plugin adds `POST_NOTIFICATIONS` for Android 13+.
- Add `android-shell/google-services.json` to `.gitignore`.
- `.github/workflows/android-apk.yml`:
  - Before `expo prebuild`, decode the `ANDROID_GOOGLE_SERVICES_JSON_B64` secret into `android-shell/google-services.json` when it's set.
  - In the step summary, add "push: enabled" or "push: disabled (no Firebase config)".
  - Never print the file.

### Runtime (`src/App.tsx`; split the push code into `src/push.ts`)

**Channel.** On startup, create the channel `scan-alerts` (name "Scan alerts", importance HIGH). It has to exist before the first message arrives.

**Foreground.** `setNotificationHandler` doesn't show a banner while the app is in the foreground, because the visible queue already lists the new scans. This matches `shouldSuppressSystemNotification` in `sw.js`. In the background or after the app is killed, Android shows notification messages itself.

**Bridge, shell to page.** `injectedJavaScriptBeforeContentLoaded` defines `window.StockbotShell = { platform: 'android', push: 'fcm' | 'none', version }`. Use `'none'` when the build had no Firebase config.

**Bridge, page to shell.** `onMessage` accepts JSON messages only when `event.nativeEvent.url` starts with `APP_URL`, and ignores everything else.

- `{ type: 'push.enable' }`:
  1. Call `requestPermissionsAsync()`.
  2. Get the token with `getDevicePushTokenAsync()`.
  3. Reply `{ type: 'push.token', token }`, or `{ type: 'push.error', reason: 'denied' | 'unavailable' | 'failed' }`.
- `{ type: 'push.disable' }`: reply with the current token, so the page can DELETE it.
- `{ type: 'push.status' }`: reply `{ type: 'push.permission', value: 'granted' | 'denied' | 'default' }`.

**Bridge, replies.** Replies go back through `webView.injectJavaScript`, which dispatches `window.dispatchEvent(new CustomEvent('stockbot-shell', { detail }))`. JSON-encode the detail; never splice it into the script as code.

**Token rotation.** `addPushTokenListener` sends `{ type: 'push.token-changed', token }` to the page, which saves it again.

**Tap.**

- `addNotificationResponseReceivedListener` handles a tap while the app is running.
- `getLastNotificationResponseAsync()` handles a tap that launched the app.
- Either way, read `data.url`. Accept only a relative path or a URL under `APP_URL`, then load it in the WebView. Reuse the origin rule in `onShouldStartLoadWithRequest`.

**Testing.** The shell has no unit tests today. Keep the bridge's message parsing and URL check in plain functions in `src/push.ts`, so `npm run typecheck` covers their types and a later test can import them.

---

## Part D: Web app (`frontend/`, `shared/`)

### Shell detection

Add `frontend/src/native/shell.ts`:

- Read `window.StockbotShell`. Declare the global type; don't use `any`.
- Send with `window.ReactNativeWebView.postMessage`.
- Await replies on the `stockbot-shell` event, with a timeout.
- Narrow incoming details from `unknown`.

### Push flow (`pushAlerts.ts`)

**Turning on.** When `StockbotShell.push === 'fcm'`, `ensurePushSubscription` uses the shell instead of the service worker:

1. Ask the shell for a token (`push.enable`).
2. Call `savePushSubscription({ kind: 'fcm', token, userId, deviceId })` with the same device id the browser path keeps.
3. Call `setBackgroundAlerts(true)`.

The existing `PushSubscribeResult` reasons stay. Map the shell's replies onto them:

- `denied` → `'denied'`
- `unavailable` → `'no-push'`
- a failed save → `'save-failed'`

**Turning off.** `releasePushSubscription` asks the shell for its token and DELETEs it.

**Token change.** On `push.token-changed`, if this device has alerts on, save again.

### Settings switch

`ScanAlertSetting.tsx` and `scanAlertCopy.ts` work as follows inside the shell:

- Permission comes from `push.status`, not `Notification.permission`.
- Copy for this case:
  - Denied: "Android blocked notifications for Stockbot. Turn them on in Settings > Apps > Stockbot > Notifications."
  - `StockbotShell.push === 'none'`: "This build of the app can't receive alerts."
  - Server reports `fcm: false`: the existing "not set up on this pantry" copy.
- `scanAlertScopeCopy` stays true: the switch covers this phone only.

### In-page fallback

`showScanAlert`'s in-page fallback already does nothing in the WebView (no `Notification`). Leave it alone.

### Vitest

- Stub `window.StockbotShell` and `window.ReactNativeWebView`, and restore them after each test.
- Cover:
  - turning alerts on (token saved with `kind: 'fcm'`)
  - denied (nothing saved, switch off, Android copy shown)
  - turning alerts off (DELETE by token)
  - a token change (saved again only when alerts are on)
- The browser path is unchanged when `StockbotShell` is absent. Existing tests cover it; add one test that the shell path never touches `navigator.serviceWorker`.
- Run the shuffled-order command from `frontend/AGENTS.md` a few times.

---

## Order of work

1. **Part A (grokbot).** It doesn't depend on the code. Its outputs are the CI secret, the key handed to CJ, and the setup record.
2. **Parts B, C and D in one PR** (CJ prefers batched PRs for this migration). It's safe to merge before Part A finishes:
   - With no FCM key on the server, FCM saves get the "not set up" message.
   - With no `google-services.json` in CI, the APK builds with `push: 'none'`.
3. **Deploy and install.** The key has been on the Pi since 2026-12-11. The PR's normal deploy recreates the container with the new compose passthrough, and the server picks the key up then. CJ then sideloads the new APK from the `stockbot-apk` artifact.

## End-to-end check (on the phone)

1. Install the new APK. Turn on the switch in Settings, and accept Android's prompt.
2. Swipe the app away. Scan an item with the scanner. After the five-minute quiet period, a "Scan alerts" notification arrives.
3. Tap it. The app opens on the scan queue tab for that direction.
4. Confirm the batch in the web browser, then make a new batch. The confirmed batch isn't announced again.
5. Turn the switch off. The next batch sends nothing to the phone, and the row is gone from `push_subscriptions`.
6. Desktop or browser Web Push still works as before.

## Out of scope

- iOS (APNs).
- Production signing and Play Store release (ADR-006 leaves these for later).
- Moving browser Web Push onto FCM.
- Retrying or queueing failed sends.

---

## As built

Where the code differs from the plan above:

- **Token format.** FCM tokens contain a colon, so the server accepts letters, digits and `- _ : .` (20–4096 characters). The plan's "no `:`" rule was wrong. A bad token gets "Enter a push token from this device."
- **Test hooks.** Instead of `FCMEndpoint` and `FCMToken` fields on the config, `push.Config` holds `FCM *push.FCM` with `BaseURL` and `Token`. Tests point it at an `httptest` server.
- **Dropping tokens.** Firebase answers `UNREGISTERED` and `NOT_FOUND` for a forgotten token. `INVALID_ARGUMENT` removes the row only when the error names `message.token`, so a malformed message never deletes a good device.
- **Key check at startup.** `NewFCM` parses the private key when the server starts, so a damaged key turns Android alerts off with a log line instead of failing on the first scan.
- **Startup log.** The server logs one of: `Android app push (FCM) is on`, `FCM_SERVICE_ACCOUNT_B64 is set but not usable`, or `is off until FCM_SERVICE_ACCOUNT_B64 is set`. This is the line the Network Engineer agent checks after the deploy.
- **Rows without a sender.** A row whose kind the server can't send (an app token with no Firebase key, or a browser with no VAPID keys) is skipped and kept, with one log line per batch.
- **Shell.** `expo-notifications` and `expo-constants` are pinned. `expo install` couldn't run here because `api.expo.dev` is blocked, so the versions were picked from npm. The first CI build is the check that they match SDK 58. `app.config.js` records whether `google-services.json` was present as `extra.pushEnabled`, and the shell reports `push: 'none'` when it wasn't.
- **Page-to-shell requests** are ignored unless the WebView's own page URL is the Stockbot site. Notification links are opened only if they stay on that site.
- **Bridge code is shared.** The messages, the reply checks and the rule for what a tapped notification may open live in `shared/androidBridge.ts`. The Android app and the web page both import it, and `shared/androidBridge.test.ts` covers it, so the shell needs no test runner of its own.
- **Automated phone check.** `TestPushUnrecognizedScanReachesTheAndroidApp` registers an app token over the API, sends a scan, and checks that Firebase is asked to alert that token with the link to the right scan tab. The Vitest suite covers turning alerts on and off in the app, a denied permission, and where a tapped notification goes. The sender tests cover which tokens get deleted.
- **Not done.** The existing sign-out, retire and purge tests weren't extended with an app-token row. Those paths delete by household or user, not by kind, so they already cover these rows.
- **Left manual.** Only two things can't be automated here: Google delivering a message to a physical phone, and Android's own permission dialog. Everything up to Firebase's API, and everything after the app receives a tap, is covered by the tests above.
- **Deploy docs.** `deploy/.env.example` and `deploy/README.md` do not mention `FCM_SERVICE_ACCOUNT_B64` yet. `deploy/host_setup_transaction_test.sh` allows a PR that touches those files (or `public_compose_test.go`) to change only host-setup files, so the docs need their own small PR. The compose passthrough is in this PR, and `cmd/server/fcm_compose_test.go` locks it.
