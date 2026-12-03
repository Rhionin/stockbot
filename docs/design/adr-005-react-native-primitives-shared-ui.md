# ADR-005: The shared UI is React Native primitives and a Mantine-named theme

- Status: Proposed, for CJ's review. It records what the code already does; the direction comes from CJ's 2026-12-02 statement and the measurements below.
- Date: 2026-12-03
- Supersedes: [ADR-002](adr-002-tamagui-ui-library.md) (the Tamagui library choice and its amendment).
- Builds on: [ADR-004](adr-004-web-led-react-native-migration.md), which still governs direction, sequencing, and acceptance.

## Decision

1. **The shared UI is built from React Native's own components** (`View`, `Text`, `Pressable`, `TextInput`, `Modal`) in `ui/src/primitives`. On the web, react-native-web renders them. No third-party UI or styling library (Tamagui, gluestack, NativeWind) sits between our components and React Native.
2. **One theme module, named by the web app's own variables.** `ui/src/theme` asks for values by their Mantine CSS custom property (`--mantine-spacing-sm`, `--mantine-color-text`). On the web the answer is `var(--…)`, so a migrated component repaints with the same variables as the Mantine screens around it, including dark mode. On native the same names resolve to values in `nativeTheme.generated.ts`, which is generated from the web theme and locked by a test. The web theme stays the source of truth for how things look.
3. **Platform differences are file twins with identical props.** `Modal.web.tsx` and `Modal.tsx` take the same props. The web twin may use the DOM (portals, focus traps, `<a href>`); the native twin may not. Web-only CSS and test hooks go through `data-ui` attributes and `webStyle`, which do nothing on native.
4. **Both twins are checked.** `frontend/tsconfig.app.json` type-checks the web twins and `frontend/tsconfig.native.json` the native ones, both under `npx tsc -b`. A parity spec renders each shared component beside the Mantine one it replaces and compares text, painted boxes, pixels, hover, and focus in both color schemes. See [shared-ui-migration.md](shared-ui-migration.md).
5. **Mantine retires one component at a time.** Unmigrated screens stay on Mantine and the established web theme. A migration is not a redesign. Dropping a Mantine quirk is allowed when the screen still looks right, and the guide records each one.

## Why this, not Tamagui

- **CJ's constraint was "not two totally disparate UIs", not a framework.** Anything that gives web and Android the same components and the same theme meets it.
- **Cost.** Measured in the Vite 8 build of 2026-12-02 (minified gzip, one component): react-native-web about 27 KB; `@tamagui/core` and `@tamagui/stacks` about 43 KB. Tamagui's compiler cannot extract on Vite 8, so it would add its runtime on top of react-native-web, which the web needs anyway for `Pressable` and `TextInput`.
- **Theme.** A migrated component must paint with exactly what the Mantine screens paint. Tamagui would need its own theme that copies the Mantine variables and tracks them. The theme module here reads them directly.
- **Measured so far** (production bundle, gzip): the first migration added 30.6 KB of JavaScript (+7%), almost all the one-time react-native-web runtime. The form controls and sign-in pages after it added 6.1 KB (+1.3%). The checkbox and modal slices were not measured.

## What we take on

- **We own the primitives.** Mantine gave us keyboard behavior, focus handling, and ARIA for free. Radio arrow keys, Checkbox, and the Modal's focus trap, scroll lock, and focus return are now our code and our tests. Each primitive needs its own parity case and behavior tests.
- **react-native-web quirks leak.** For example, press handlers update in a passive effect, `TextInput` drops `name` and `required`, and `Linking.openURL` opens a new tab. The guide lists the workarounds.
- **Native is checked, not run.** Nothing has rendered on an Android device or emulator. The type-check and the shared theme reduce the risk but do not remove it.

## Not decided here

- **The Android shell:** Expo or bare React Native, navigation, and how native builds consume `ui/`. The earlier `mobile/` prototype is deleted and is not a starting point. This needs its own ADR, written when the web migration is far enough along for a first native screen.
- **When Mantine leaves the web build.** It stays until its last use goes. A dialog slice, `Select`, `NumberInput`, `Menu`, `Drawer`, and router-based links are still on it.
- **Animation and gesture libraries on native.** Reconsider when a screen needs more than React Native's `Animated`.

## Revisit if

- A needed native behavior (gestures, sheets, accessibility) is costly to build on bare primitives and a library offers it without a second theme.
- Tamagui's compiler supports the current Vite and the bundle trade-off flips.
- Android work shows the twin approach doubling effort on many components.

## Consequences

- ADR-002's library choice is closed. Its spike evidence stays as history.
- The Tamagui modules in `ui/` and the `mobile/` prototype were deleted on 2026-12-03, so nothing in the repo uses Tamagui.
- Contributors follow the shared-ui migration guide, not a library's own documentation.
