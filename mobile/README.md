# Stockbot for Android and web

The phone app scans groceries into the household pantry, then confirms the waiting scans. It talks to the same API as the web app. Sign-in is a personal account (email and password). The server address and the session token stay in the device secure store. The password is never saved.

This project is Expo SDK 58 (React Native 0.88). The standalone Android preview below does **not** need Expo Go, a computer, or a JavaScript development server to run. Expo Go remains an option for development.

## Install the GitHub Actions APK (no Expo account needed)

1. Open the [Android preview APK workflow](https://github.com/Rhionin/stockbot/actions/workflows/android-apk.yml). Select a successful run for the branch you intend to test, and check its source commit. While this work is unmerged, use the run linked from the APK pull request, not the older app on `master`.
2. Under **Artifacts**, download **stockbot-android-preview**. GitHub may require you to sign in with an account that can access this repository. Artifacts expire after 14 days; rerun the workflow if needed.
3. Extract the ZIP. The installable file is **app-release.apk**, not the ZIP or an AAB. New builds also include `app-release.apk.sha256` and `app-release.apk.verification.json` (source commit, package/version, supported architectures and signing certificate). On a computer, `sha256sum -c app-release.apk.sha256` checks the download from that directory.
4. Transfer the APK to an Android phone, or download and extract it there. Android 7.0 / API 24 or newer is required. Open the APK in the phone's Files app; allow **Install unknown apps** for that source when Android asks, then install Stockbot. You can turn that permission off again afterward.
5. Open **Stockbot** from the launcher. Leave the server as `https://stockbot.rhionin.com`, and sign in with your **personal account email and password**, not the retired household password. Allow camera access when prompted. A working HTTPS Stockbot server and an existing account are required; account creation, invitations and password reset still use the website.

With USB debugging enabled, an alternative is `adb install -r app-release.apk`.

### What this preview guarantees (and does not)

The workflow generates Android with Expo prebuild and runs `:app:assembleRelease`. The JavaScript bundle and assets are embedded, so no Metro server or Expo Go is involved. Before upload, the verifier checks the APK signature, Stockbot package/launcher/name, camera and internet permissions, absence of microphone permission, a nonempty bundle, ARM64 support, and a non-debuggable application with cleartext HTTP explicitly disabled. This checks packaging, **not** installation, rendering, camera decoding, sign-in, or confirmation on a real phone.

These CI builds use the generated **Android debug/test signing key**, even though they are release-mode builds. They are for initial testing, not trusted long-term distribution or Play Store submission. Do not use this key for a production release. The JSON report records the certificate so you can distinguish builds.

The package id is `com.rhionin.stockbot`, the same as the planned EAS build. A differently signed APK cannot update an installed copy. If Android reports a signature conflict, uninstall the old Stockbot app before installing the new one; this clears the saved server/session and requires sign-in again, but does not delete pantry data on the server. CI currently uses version code `1`; it does not use EAS's remote auto-increment. A newer-version or differently signed EAS install may also require uninstalling before returning to CI builds.

**OTA updates are currently disabled:** no Expo project owner/id is configured. Installing this preview does not enroll it in future EAS updates. Until the one-time setup below is completed and a new EAS APK is installed, get changes by downloading and installing another APK.

### Phone smoke test before sharing with family

- Install and open with no Metro server running; confirm the sign-in screen appears.
- Sign in to the intended HTTPS server. Force-close and reopen; confirm the session survives.
- Allow camera access and scan a known product in Stock in mode. Check it appears in Queue, confirm it, and verify inventory on the website.
- Select Stock out, scan the same product, confirm removal, and verify inventory decreases. Scanning only queues a change; it must not claim stock moved before confirmation.
- Deny camera access and check the app explains how to enable it. Switch tabs and return to Scan.
- Disconnect the network; check the offline notice, reconnect, and check Queue recovers. If the account has several households, verify switching clears the previous household's scans.
- Sign out and confirm reopening does not reveal the old household's queue.
- For later EAS-enabled builds only, deliver an OTA update and check the Household build stamp changes after relaunch.

Record the APK source commit, verification JSON, phone/Android version, and any failed step. A successful CI build alone does not complete this checklist.

## Shared UI migration status

The target is one Expo app for Android and web, not a WebView wrapper. The sign-in, Scan, Queue and Household surfaces live in `mobile/`; shared contract, copy and queue logic live in `shared/`, with cross-platform Tamagui components in `ui/`. The Mantine app in `frontend/` still serves the live website and contains the remaining inventory, shopping and administration screens.

The initial migration is in [PR #753](https://github.com/Rhionin/stockbot/pull/753), with the standalone CI build stacked in [PR #780](https://github.com/Rhionin/stockbot/pull/780). They must land in that order. The Expo queue's live web route swap waits for [#764](https://github.com/Rhionin/stockbot/issues/764); a sideloaded APK does not depend on that serving change. See [ADR-003](../docs/design/adr-003-one-expo-app-for-web-and-android.md) for the remaining screen-port order.

## Run it

From the repository root:

```bash
cd mobile
npm ci
npx expo start
```

Node 24 matches `mobile/.nvmrc`.

Then open the project in Expo Go:

1. Install Expo Go for SDK 58.
   - Android: install the Expo Go 58 APK from [expo/expo-go-releases](https://github.com/expo/expo-go-releases/releases), or follow the link `npx expo start` prints when the installed Expo Go is older.
   - iOS Simulator: press `i` in the Expo CLI. It installs a matching Expo Go.
   - iPhone: until the App Store build is SDK 58, install Expo Go 58 from [expo.dev/go](https://expo.dev/go).
2. Start the dev server with `npx expo start` and scan the QR code (Android Expo Go, or the iPhone camera, which hands off to Expo Go). The phone and the computer need to be on the same network.
3. On the Stockbot screen, leave the server as `https://stockbot.rhionin.com` or type another address, including `https://` or `http://`. A pantry on your LAN can be `http://192.168.1.20:8080` in Expo Go; the server then points sign-in at its public address.
4. Enter your email and password and press Sign in. The app sends `POST /api/auth/login` with the header `X-Stockbot-Client: expo/<version>`, and the server answers with a session token. The app stores the address and token, and later requests send `Authorization: Bearer <token>`. A `401` from any other request signs the phone out. A `426` or a `minClientVersion.expo` above the app version shows "Update Stockbot to keep using it." instead.
5. Allow the camera when the scan screen asks. Point it at a package barcode. Confirm the scan on the Queue tab.

The dev server is only for the JavaScript bundle. The pantry API is the server address you saved, so the phone does not need the Go server running on your computer unless that is the address you entered.

## What the three tabs do

- Scan reads barcodes with the camera, in the formats the web scanner uses. A repeat of the same code within two seconds is ignored. `STOCK_IN` and `STOCK_OUT` switch the shared scan mode instead of creating a scan. Putting away and Using up call `POST /api/scanner/mode`.
- Queue lists pending scans and confirms one or all of them.
- Household shows the signed-in account and household, switches household when the account belongs to more than one, and signs out. Signing out or switching household clears the queue and scan screens so nothing from the previous household shows.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run test:apk
```

## Standalone Android build

The GitHub Actions path above already builds standalone test APKs without an Expo account. EAS is the separate path for managed signing, internal install links and later over-the-air updates. The manual EAS update workflow requires the one-time setup below; the Android preview APK workflow does not.

What is configured:

- `eas.json` has two profiles. `preview` builds an internal-distribution APK on the `preview` channel. `production` builds a Play Store AAB on the `production` channel. Both use EAS-managed signing keys and let EAS count `versionCode` up on every build.
- `app.config.ts` turns on EAS Update only after `extra.eas.projectId` exists. Until then `updates.enabled` is false, so a plain `npx expo start` is unchanged.
- `runtimeVersion` follows the native fingerprint. An update only reaches builds whose native code matches it. Changing a native dependency or a config plugin needs a new build, not an update.
- Release builds refuse cleartext HTTP (`expo-build-properties`). Use the `https://` address. Expo Go in development still allows a `http://` LAN address.
- The Household tab ends with the build stamp: the installed version and build number, the update id (or `embedded`), and the runtime version. Use it to check which update a phone has.

### One-time setup (CJ, with the Expo account)

1. Create or pick the Expo account that will own the project and the Android signing key.
2. From `mobile/`, run `npx eas-cli@latest login`, then `npx eas-cli@latest init`. It writes `owner` and `extra.eas.projectId` into `app.json`. Commit that change.
3. Create a robot access token at expo.dev (account settings, Access tokens) and add it to the GitHub repository as the secret `EXPO_TOKEN`. The update workflow stops with a message if it is missing.

### Build and install

```bash
cd mobile
npx eas-cli@latest build -p android --profile preview
```

The first build asks EAS to create the signing key. When it finishes, EAS prints an install link and QR code. Open it on the phone, allow installing from that source, and install the APK. Then sign in with your email and password.

### Send an update

Either run it locally from `mobile/`:

```bash
npx eas-cli@latest update --channel preview --message "What changed"
```

or run the Mobile EAS Update workflow from the Actions tab (manual only, it asks for a message). Dispatch it from the branch whose native fingerprint matches the installed APK, normally `master`. Open the app twice: the first launch downloads the update and the next one runs it. Check the Update line on the Household tab.

### Play Store

`npx eas-cli@latest build -p android --profile production` makes the AAB. Submitting it needs a Google Play developer account and a service-account key, which are not set up yet.
