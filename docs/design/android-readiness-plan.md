# Android readiness: web-led React Native migration

- Status: Current strategy, corrected by CJ on 2026-12-02.
- Authority: [ADR-004](adr-004-web-led-react-native-migration.md).
- Goal: Android emerges from the existing web app as its Mantine rendering is migrated incrementally to React Native-compatible shared UI.

## Starting point

The web app in `frontend/` is the product baseline. Preserve its appearance, workflows, edge cases, and tests. It remains live while individual components and features are migrated.

The separate Expo implementation in `mobile/` is a rejected prototype, not the app to improve and substitute for the website. PR #753's Expo-first replacement plan, its Q1–Q10 queue rollout, the inventory port plan, and issue #764's route-serving change are superseded. PR #780 produced an installable prototype, and CJ confirmed installation and login; that is not acceptance of its UI or proof of completed shared-screen migration. The prototype was removed from the repository on 2026-12-03.

## Work, in order

### 1. Reconcile the old work

Flag the replacement-app PRs and serving ticket with the corrected direction. Do not merge their UI, routing, or deployment approach. Evaluate useful platform-independent logic and adapters separately; keep only changes that preserve the current web contract. Plan removal of the rejected prototype as a separate reviewed code change.

### 2. Prove one incremental Mantine replacement on the web

Select a bounded component from an existing web workflow and capture its current visual/behavioral baseline. Integrate React Native Web and the recorded shared-library choice into the existing Vite app just far enough to replace that component in place.

Keep surrounding Mantine screens, routes, and the current web build. Verify desktop/narrow layouts, keyboard/focus, accessibility, customer-visible states, existing tests, and production bundle/runtime impact. Resolve the recorded Tamagui/Vite limitations here; do not avoid them by reviving the mobile-first app.

The first milestone is an accepted migration of the existing web component with parity, not a standalone demo or APK.

### 3. Extend the pattern through web workflows

Migrate bounded parts of the current web screens into reusable React Native-compatible components without redesigning the product. Preserve frontend regression tests and add shared/native coverage as appropriate. Choose subsequent slices after the integration proves itself; the old port order and timelines are withdrawn.

Continue normal web feature work. In-flight web changes, including PR #734's inventory work if accepted, become part of the baseline rather than being bypassed by porting an older screen.

### 4. Build Android around the accepted shared implementation

Use the same accepted migrated components and feature logic, with thin platform adapters for native capabilities and navigation integration. Do not write parallel Scan/Queue/Household or other feature screens derived from the old prototype.

Choose and review the native shell/build approach explicitly. The previous Expo application and EAS/Router setup are not automatically retained. Verify the shared workflow on an Android device for product fidelity, not just installation and authentication.

### 5. Distribute the web-derived app

Produce a sideloadable APK after shared UI fidelity is demonstrated. Review signing continuity, versioning, update delivery, and any required account setup for the chosen tooling. Google Play and iOS are separate later decisions; neither blocks the web component migration.

### Status, 2026-12-05

Step 4's native host is decided: [ADR-006](adr-006-android-webview-host.md). `android-shell/` ships the web app in a WebView behind a connect screen built from the shared primitives, and CI builds the APK. Rendering individual workflows natively remains a later, per-workflow step.

## Completion evidence

- Existing web behavior and design remain intact as Mantine usage is reduced.
- Migrated web and Android features import the same rendering implementation, not only common types/copy/API logic.
- Existing web tests remain meaningful; visual, interaction, accessibility, and native-device checks cover the migrated workflow.
- No web route was replaced by the rejected prototype and no shortcut required deleting the existing product.
- APK delivery is reported separately from shared UI acceptance.

See ADR-004 for full guardrails and salvage criteria. This plan makes no new duration estimates before the bounded web integration has been measured.
