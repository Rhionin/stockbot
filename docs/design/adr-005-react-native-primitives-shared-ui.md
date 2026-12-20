# ADR-005: The shared UI is React Native primitives and a web-derived theme

- Status: Accepted by CJ on 2026-12-12, after the Tamagui and Unistyles spikes (see "Decision 2026-12-12" below). Don't reopen the styling-library question without new on-device evidence.
- Date: 2026-12-03
- Implementation: complete. Mantine was removed from the web app on 2026-12-05 and the theme variables were renamed from `--mantine-*` to `--stock-*`. The text below keeps the decision as it was made; where it describes Mantine as still present, that was true when written.
- Supersedes: [ADR-002](../archive/adr-002-tamagui-ui-library.md) (the Tamagui library choice and its amendment).
- Builds on: [ADR-004](adr-004-web-led-react-native-migration.md), which still governs direction, sequencing, and acceptance.

## Decision

1. **The shared UI is built from React Native's own components** (`View`, `Text`, `Pressable`, `TextInput`, `Modal`) in `ui/src/primitives`. On the web, react-native-web renders them. No third-party UI or styling library (Tamagui, gluestack, NativeWind) sits between our components and React Native.
2. **One theme module, named by the web app's own variables.** `ui/src/theme` asks for values by their CSS custom property. At decision time these were Mantine's (`--mantine-spacing-sm`, `--mantine-color-text`); they are now `--stock-spacing-sm` and `--stock-color-text`, defined in `ui/src/theme/theme.css`. On the web the answer is `var(--…)`, so every component repaints with the same variables, including dark mode. On native the same names resolve to values in `nativeTheme.ts`, hand-edited with `theme.css` and locked by `themeContract.test.ts`. The web theme stays the source of truth for how things look.
3. **Platform differences are file twins with identical props.** `Modal.web.tsx` and `Modal.tsx` take the same props. The web twin may use the DOM (portals, focus traps, `<a href>`); the native twin may not. Web-only CSS and test hooks go through `data-ui` attributes and `webStyle`, which do nothing on native.
4. **Both twins are checked.** `frontend/tsconfig.app.json` type-checks the web twins and `frontend/tsconfig.native.json` the native ones, both under `npx tsc -b`. While Mantine was still in the app, a parity spec rendered each shared component beside the Mantine one it replaced; it was retired with Mantine. See [shared-ui-migration.md](shared-ui-migration.md).
5. **Mantine retired one component at a time, and is now gone.** The migration was not a redesign, and dropping a Mantine quirk was allowed when the screen still looked right; the guide records each one. `@mantine/*` imports are banned by lint.

## Decision 2026-12-12: no styling library

CJ chose to stay on these primitives, with no Tamagui and no Unistyles. Two draft spikes were measured and then closed without merging: a single-button comparison of both libraries, and a 200-row scan-queue screen built with Tamagui and installed on CJ's Android phone.

- **Tamagui 3 fails on Android, which matters most once the app ships.** On the phone it had 32 slow frames out of 218 while scrolling (current primitives: 2 of 237), a 253 ms theme switch (76 ms) and a 127 ms list load (71 ms). On the web it added 57 KB gzip, more than twice the 25 KB budget. It did keep one set of components for both platforms, and it is pure JavaScript.
- **Unistyles 3 is unproven and costly to adopt.** It was never run on a device. It needs native modules and a mandatory Babel plugin that fails silently when misconfigured (the page renders unstyled), and it added 50 KB gzip on the web for a single button.
- **What would reopen it:** an Android styling need the primitives can't meet. The first step then is to run Unistyles on a phone with the same demo screen. Tamagui would also need its native compiler step, which the spike didn't use.

One gap the spikes exposed stays on our list: the shared toast host positions itself with web-only styles, so on native it needs a frame to sit in.

## Why this, not Tamagui

- **CJ's constraint is the UI, not the framework.** On 2026-12-02: "I'm dead set on not having two totally disparate UIs." On 2026-12-03 he added that a framework is fine as long as it is compatible with his primary vision for the UI. So the test for any library is not whether it is a library: it must let web and Android share the same components and the same theme, and let a migrated screen keep the web app's look and behavior. Tamagui did not clear that bar at a fair price today (below). Plain primitives do, with the least to maintain.
- **Cost.** Measured in the Vite 8 build of 2026-12-02 (minified gzip, one component): react-native-web about 27 KB; `@tamagui/core` and `@tamagui/stacks` about 43 KB. Tamagui's compiler cannot extract on Vite 8, so it would add its runtime on top of react-native-web, which the web needs anyway for `Pressable` and `TextInput`.
- **Theme.** A migrated component must paint with exactly what the Mantine screens paint. Tamagui would need its own theme that copies the Mantine variables and tracks them. The theme module here reads them directly.
- **Measured so far** (production bundle, gzip): the first migration added 30.6 KB of JavaScript (+7%), almost all the one-time react-native-web runtime. The form controls and sign-in pages after it added 6.1 KB (+1.3%). The checkbox and modal slices were not measured.

## What we take on

- **We own the primitives.** Mantine gave us keyboard behavior, focus handling, and ARIA for free. Radio arrow keys, Checkbox, and the Modal's focus trap, scroll lock, and focus return are now our code and our tests. Each primitive needs its own parity case and behavior tests.
- **react-native-web quirks leak.** For example, press handlers update in a passive effect, `TextInput` drops `name` and `required`, and `Linking.openURL` opens a new tab. The guide lists the workarounds.
- **Native is checked, not run.** Nothing has rendered on an Android device or emulator. The type-check and the shared theme reduce the risk but do not remove it.

## Not decided here

- **The Android shell:** Expo or bare React Native, navigation, and how native builds consume `ui/`. The earlier `mobile/` prototype is deleted and is not a starting point. This needs its own ADR, written when the web migration is far enough along for a first native screen.
- **When Mantine leaves the web build.** Decided and done: it left on 2026-12-05.
- **Animation and gesture libraries on native.** Reconsider when a screen needs more than React Native's `Animated`.

## Adopting a framework later

A library is welcome when it passes three checks against the decision above:

1. **One UI.** It renders the same components on web and Android, with no second set of screens.
2. **The web look.** It reads the `--stock-*` theme (or replaces it without a visible change to screens).
3. **Cost.** Its measured bundle and maintenance cost is lower than building the behavior ourselves.

## Revisit if

- A needed native behavior (gestures, sheets, accessibility) is costly to build on bare primitives and a library offers it without a second theme.
- Tamagui's compiler supports the current Vite and the bundle trade-off flips, or another framework passes the three checks above.
- Android work shows the twin approach doubling effort on many components.

## Consequences

- ADR-002's library choice is closed. Its spike evidence stays as history.
- The Tamagui prototype modules in `ui/` and the `mobile/` prototype are removed by their own cleanup change (PR #806). Nothing in the shared UI uses Tamagui.
- Contributors follow the shared-ui migration guide, not a library's own documentation.
