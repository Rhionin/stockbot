# ADR-007: iOS host is the same WebView app as Android

- Status: Accepted, 2026-12-22. CJ asked for an iOS version ("Let's also have you work on building an iOS version of the app"), and left the calls that don't need them to Claude while they are away.
- Builds on: [ADR-006](adr-006-android-webview-host.md) (Android host is a WebView around the web app) and [ADR-004](adr-004-web-led-react-native-migration.md) (one UI, web-led).

## Decision

The Expo project in `android-shell/` also builds for iOS. It's the same app on both platforms: it loads `https://stockbot.rhionin.com` in a WebView, opens other sites in the browser, and shows the offline screen from the shared primitives. There is no second project and no second UI.

- **Bundle id:** `app.stockbot`, the same as the Android package.
- **Back navigation:** iOS has no back button, so the WebView's swipe-back gesture takes the place of Android's back handler.
- **Camera:** barcode scanning uses the web app's camera through WKWebView. That needs the camera usage text in `Info.plist` and inline media playback.
- **Scan alerts are off on iOS for now.** The bridge tells the page `push: 'none'` on iOS, so the page shows alerts as unavailable instead of offering a sign-up that can't work. Alerts to an iPhone need an APNs key, and that needs an Apple Developer account.
- **The folder keeps its name, `android-shell/`.** Renaming it would touch every workflow, doc and import path for no change in behaviour. A rename can come later, on its own.

## Build and release

- `ios-simulator.yml` builds an unsigned app for the iPhone simulator on a macOS runner and uploads it as the `stockbot-ios-simulator` artifact. That needs no Apple account. It proves the shared code and the native modules compile for iOS on every change to the shell, `ui/` or `shared/`.
- **Runner and Xcode:** the macOS 26 Intel runner with Xcode 26.6. Expo 58 targets Xcode 27, which GitHub's images don't have yet. Xcode 26.0 to 26.3 reject a strict-concurrency line in Expo's `expo-modules-jsi`, while 26.4.1 and 26.6 build it. The Intel runner is used because GitHub's arm64 macOS pool twice gave the job no runner.
- **Installing on a real iPhone, TestFlight and the App Store** all need the Apple Developer Program, which costs US$99 a year. CJ agreed to join on 2026-12-22.
- **`ios-testflight.yml`** builds a signed app and uploads it to TestFlight. It only runs when started by hand. It signs automatically through an App Store Connect API key, so Xcode creates and renews the certificate and profile, and no certificate is stored in the repo. Until the setup exists, it stops after its first step and lists what is missing.
- **CJ's setup, in order (each step in GitHub or Apple's sites, never through chat):**
  1. Enrol in the Apple Developer Program.
  2. Register the explicit App ID `app.stockbot` under Certificates, Identifiers & Profiles (App Store Connect's New App list only shows registered ids), then in App Store Connect create the app "Stockbot: Pantry Inventory" with that bundle id.
  3. Create a Team API key with the Admin role (Apple refuses cloud signing from App Manager and Developer keys), then add `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_P8_B64` (the `.p8` file, base64-encoded) as repository Actions secrets.
  4. Add the Team ID as the repository Actions variable `APPLE_TEAM_ID`.
  5. After the first upload, add yourself as an internal tester in TestFlight.
- **Scan alerts on iPhone** need an APNs key later. That's a separate decision.

## Consequences

- A primitive or native module that stops compiling for iOS fails the pull request, as it already does for Android.
- The web app now has two app platforms. `frontend/src/native/shell.ts` treats `ios` like `android` without push.
- macOS runner minutes are free on this public repository. If the repository goes private, they count at ten times the Linux rate, and the workflow's triggers should be narrowed to `android-shell/**`.
