# ADR-004: Evolve the web app into the shared React Native UI

- Status: Accepted direction — CJ's explicit clarification on 2026-12-02. Individual implementation changes still require review.
- Supersedes: ADR-003's mobile-first replacement direction, its queue/inventory port plans and Expo web-serving ticket, and conflicting sequencing in ADR-002.
- Product baseline: the existing web app in `frontend/`, not the Expo prototype in `mobile/`.
- Delivery sequence: web component migration, web parity acceptance, shared feature adoption on Android, then APK distribution.

## Decision and correction

CJ's instruction is to "evolve my web app to transition from mantine to react native." The existing web app contains the product investment: its screens, design, information hierarchy, workflows, and edge-case behavior are the specification to preserve.

The rejected interpretation was to grow the separate Expo phone app, port web features into its screens, serve that app on the website, and delete `frontend/`. That is what the unmerged ADR-003 and PR #753 proposed. It was not a faithful implementation of the intended web-led migration.

The current Expo app is rejected as the product/UI starting point. Do not improve it into a replacement, use its appearance or reduced feature set as the target, or route the website to it. Discard that application approach, not the working web product.

## What migration means

Mantine is a web rendering library; its components cannot simply be bundled into a native Android app. Changing that layer requires implementation work. It does not require inventing a different product or building screens again from a phone prototype.

Change the rendering layer incrementally inside the existing web app. Replace bounded Mantine components with React Native-compatible shared components, rendered on the web through React Native Web, while retaining the established screen composition and behavior. As a feature becomes genuinely cross-platform, its web and Android entry points must consume the same implementation, not parallel copies that merely share API types or copy.

The web app stays usable and shippable throughout. Unmigrated parts remain on Mantine. Moving a component to a shared package is allowed; replacing the product with a different application's screens is not.

## Product and architecture constraints

- Preserve the web design: palette, typography, spacing, density, content, states, and interaction details. Native platform accommodations are necessary, but are not a license for a separate mobile visual design or missing workflows. A deliberate redesign needs separate approval.
- Preserve desktop and narrow-browser behavior, keyboard navigation, focus management, screen-reader semantics, URLs/deep links, and responsive layouts. Do not force a three-tab phone shell onto desktop.
- Keep existing data flows, server contracts, cookie/CSRF behavior on web, and authorization/household isolation. Native session storage and platform transport belong behind adapters, not in duplicated product screens.
- Keep the existing Vite/React Router web entry and Go serving path during component migration. Replacing the web toolchain, router, or served bundle is not a prerequisite and needs separate justification and review if ever required.
- `shared/` remains suitable for platform-independent contracts and logic. `ui/` may hold components that actually preserve the web product. Existing prototype implementations must be audited against the web baseline before adoption.
- [ADR-005](adr-005-react-native-primitives-shared-ui.md) supersedes ADR-002's Tamagui choice with React Native primitives and a Mantine-named theme. ADR-002 recorded Tamagui as the library choice. Its Vite/compiler/runtime findings need revalidation in a bounded web integration. A technical blocker must be reported for a decision; it does not permit falling back to serving `mobile/dist`.
- Import-boundary and build rules may need narrowly scoped changes when the real web integration is implemented. Do not weaken them wholesale or assume `frontend/` can already consume native-oriented packages.

## Sequence and evidence gates

### Establish the web baseline

For the first bounded component or workflow, record its current desktop and narrow-browser appearance, all customer-visible states, interactions, and relevant tests. Start from the latest web implementation, including accepted ongoing web work. The old mobile component is not the comparison baseline.

### Prove incremental integration in the existing web app

Introduce the minimum React Native Web/shared-library plumbing necessary to replace that bounded component on its existing web route. Leave surrounding Mantine components in place. Compare before/after screenshots and behavior; exercise keyboard/focus and accessibility; measure production build size and runtime impact.

Passing a blank harness, exporting an Expo web app, or producing an APK is insufficient. If the integration cannot meet web parity or the cost is unacceptable, stop and bring the concrete issue back for review rather than moving to another app.

### Migrate the web feature without changing the product

Expand the proven pattern component by component and then workflow by workflow. Preserve existing frontend unit and end-to-end regression coverage; do not replace it with native tests that omit web behavior. Add cross-platform coverage where sharing becomes real.

There is no approval here for a wholesale screen rewrite or for the former Q1–Q10/I1–I8 execution plans. Choose the next slice from the current web app after the first integration is accepted.

### Derive native Android from the accepted shared UI

An Android entry point consumes the same migrated components and feature logic that have been accepted on the web. Keep native-specific camera, permissions, secure credentials, navigation integration, and similar platform concerns in adapters/shell code. Do not build another set of feature screens.

The native host/build tooling is a later, explicit technical decision. Rejecting the current Expo application does not itself prove that Expo can never be used as a thin build/runtime shell, but it does mean neither that application nor its router/build choices are pre-approved for reuse. Any such choice must serve the web-derived UI and be reviewed on that basis.

Prove that at least one real migrated workflow is consumed by both targets, then verify appearance and behavior on Android. Installation/sign-in alone do not meet this gate.

### Package only the web-derived result

A sideloadable APK remains a delivery goal, not a substitute for shared product fidelity. Production signing, update policy, account ownership, and eventual store release follow a working, accepted web-derived Android UI.

## Treatment of existing work

- **`frontend/`: preserve and evolve.** Do not delete it or its tested behavior in favor of the prototype. Later code organization changes must preserve the evolved web product, not recreate ADR-003 under another directory name.
- **`mobile/`: rejected prototype.** Stop product/UI development on it. Its removal or replacement is a separate, reviewed cleanup change; this documentation correction does not delete runtime code or user data. Removed from the repository on 2026-12-03.
- **PR #753 / `ccr-c57118aa-frov1n`: do not merge as a replacement-app migration.** Its feature count, tests, or shared export do not make its UI the approved baseline.
- **PR #780 / `codex/android-apk-ci`, and earlier APK work such as #246: prototype packaging only.** CJ confirmed the test APK installs and supports login, but rejected its UI. That proves those capabilities, not product acceptance or authorization to keep shipping that app.
- **Issue #764 and the Expo web-serving draft: withdrawn under this strategy.** Do not add route selection to replace web pages with `mobile/dist`, even with an initially empty route map.
- **Potentially reusable work:** contracts, pure logic, tokens, auth/transport adapters, isolated bug fixes, tests, and build lessons can be salvaged individually when verified against the current web product. No blanket cherry-pick of the prototype's screens, navigation, styles, or test expectations.
- **Historical plans:** the old estimates, port order, Q10 swap, and promise to delete the Mantine app are not active instructions. In-flight work must be reconciled with this ADR before continuing.

## Non-goals of this correction

This records direction and guardrails. It does not implement the component integration, select an untested native shell, delete the old prototype, merge/close existing PRs, deploy a new UI, or claim visual parity has been achieved.
