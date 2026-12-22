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
- **Installing on a real iPhone, TestFlight and the App Store** all need the Apple Developer Program, which costs US$99 a year and is CJ's to join. Signing, provisioning and App Store Connect setup come after that, and are recorded here when they happen.

## Consequences

- A primitive or native module that stops compiling for iOS fails the pull request, as it already does for Android.
- The web app now has two app platforms. `frontend/src/native/shell.ts` treats `ios` like `android` without push.
- macOS runner minutes are free on this public repository. If the repository goes private, they count at ten times the Linux rate, and the workflow's triggers should be narrowed to `android-shell/**`.
