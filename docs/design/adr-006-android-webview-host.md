# ADR-006: Android host is a WebView around the web app

- Status: Accepted by CJ on 2026-12-05 ("stick with the current setup, get an APK around it"), after the Tamagui spike (#846, #848) failed the Android scroll gate.
- Builds on: [ADR-004](adr-004-web-led-react-native-migration.md) (web-led migration, native host is a later explicit decision) and [ADR-005](adr-005-react-native-primitives-shared-ui.md) (React Native primitives, no UI framework).

## Decision

`android-shell/` is an Expo project that builds a sideloadable APK. It loads the web app from `https://stockbot.rhionin.com` in a WebView, with the Android back button wired to WebView history and links to other sites opened in the browser. If the page cannot load, it shows an offline screen built with the shared primitives from `ui/` and a Try again button. The address is a constant in `android-shell/src/App.tsx`; there is no server setting.

There is one UI. Every screen the web app has is on Android the day it ships, with the same cookie sign-in, and nothing is ported twice. The WebView was chosen over rendering each screen natively because the screens still depend on the web router, CSS files and DOM APIs; moving them is a separate, per-workflow effort that ADR-004 already gates on web parity.

## Consequences

- Camera scanning in the web app runs through the WebView's camera support; the APK declares `CAMERA`. Device-tested on 2026-12-05: sign-in persists across a force stop, scanning works, and the offline screen recovers.
- The APK is debug-signed. Production signing, update delivery and store release stay later decisions (ADR-004).
- Moving a workflow from the WebView to native rendering stays open: it happens screen by screen, with the shell as the host, and each such move is reviewed against ADR-004's parity gate.
- CI (`android-apk.yml`) type-checks the shell together with the shared code it imports, builds the APK and uploads it as the `stockbot-apk` artifact. Changes to `ui/` or `shared/` rebuild it, so a primitive that stops compiling for Android fails the pull request.
