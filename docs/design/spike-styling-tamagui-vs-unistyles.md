# Spike: Tamagui 3 vs Unistyles 3 for the shared UI (measurement only)

- Status: Draft evidence. Does not change [ADR-004](adr-004-web-led-react-native-migration.md) or [ADR-005](adr-005-react-native-primitives-shared-ui.md). The decision stays with CJ.
- Date: 2026-12-05
- Code: `spikes/styling/` (isolated package, not part of any product build or CI job).
- Question: if a styling library replaces the generated `--mantine-*` stylesheet, which one fits a UI where the Android app will matter more than the web, and where web and Android must share one implementation?

## What was built

One component, a pressable button that toggles light and dark, written four ways with identical token values (`tokens.ts`): the current approach (react-native-web `StyleSheet` plus a theme object), Tamagui 3.3.3 (`@tamagui/core`, runtime only), Tamagui 3.3.3 with `@tamagui/vite-plugin` (compiler on), and Unistyles 3.9.0 with its Babel plugin. Exact pins are in `package.json`. Each variant was built for the web with Vite 8.4.0 and for Android with Metro 0.87 (`@react-native/babel-preset` 0.88.1, release, minified).

Not built: the bottom sheet. Only the button was measured.

## Results

Minified gzip, one-button entry. The web numbers include React DOM and react-native-web, so read the delta column.

| Variant | Web JS | Web CSS | Web delta | Android JS | Android delta |
|---|---|---|---|---|---|
| Current (RNW styles + theme object) | 93.8 KB | 0 | n/a | 216.0 KB | n/a |
| Tamagui 3, runtime | 111.5 KB | 0 | +17.7 KB | 321.7 KB | +105.7 KB |
| Tamagui 3, compiler | 111.2 KB | 0.1 KB | +17.5 KB | same code as runtime | n/a |
| Unistyles 3 | 144.0 KB | 0 | +50.2 KB | 275.7 KB | +59.7 KB |

Android numbers are Metro JS bundles before Hermes compilation. They show relative weight, not shipped APK size.

| Check | Tamagui 3 | Unistyles 3 |
|---|---|---|
| Web: renders in headless Chromium, light and dark computed styles match the current approach exactly (background, radius, padding, height, page color) | Pass | Pass, after fixing a setup error (below) |
| Web build on Vite 8 | Builds. The "module is not defined" compiler crash recorded in ADR-002 did not reproduce on 3.3.3. | Builds |
| Compiler or plugin effect | Extracted only plain props on `<View>` into atomic CSS (4 classes). The `styled()` button was not extracted. JS size did not shrink, because the runtime stays. | The Babel plugin is required, not optional; without it the page renders unstyled. |
| Theme switching on web | CSS custom properties from the theme, the same mechanism the current stylesheet uses | Runtime call (`UnistylesRuntime.setTheme`), no CSS variable layer observed |
| Native modules required | None (pure JS) | Yes: `react-native-nitro-modules`, `react-native-reanimated`, `react-native-edge-to-edge`, plus its C++ layer. Needs a dev build; no Expo Go. |
| Android bundles | Builds | Builds |

## Setup findings worth knowing

- `@vitejs/plugin-react` 6 has no `babel` option. Unistyles' Babel plugin silently did nothing at first and the page rendered with no styles at all. It needs `@rolldown/plugin-babel`. A wrong setup fails quietly.
- The Tamagui compiler's partial extraction means component code has to be shaped for it to help; a design system made of `styled()` components gets no web CSS savings today.

## Not measured

- On-device behavior. Nothing here ran on an Android device or emulator. Unistyles 3 needs its native modules at runtime and Tamagui 3's native engine is still experimental, so a JS bundle that builds proves little about either.
- Runtime performance (re-render cost, theme switch latency, scroll lists).
- A full component set: bottom sheet, form inputs, focus rings, reduced motion.
- Hermes bytecode size and APK size.
- Why Unistyles adds about 50 KB on the web; its web layer was not profiled.

## Reading

- The two libraries trade places: Tamagui is lighter on the web (+18 vs +50 KB) and heavier in the Android JS bundle (+106 vs +60 KB). Neither wins on size alone.
- Tamagui has no native-module dependency, which keeps the Android build simple. Unistyles adds native modules and a mandatory Babel step.
- Both keep react-native-web, so both preserve the one-implementation rule. Neither needs a second set of components.
- Tamagui's theme maps onto CSS variables the way the current stylesheet does, so the existing `var(--...)` approach would carry over with the least translation.
- Nothing measured here is a reason to switch away from the current react-native-web primitives plus theme module. The case for a library would be Android-side ergonomics or polish, which this spike cannot judge without a device.

## Recommendation

If CJ wants a styling library at all, Tamagui 3 is the one to test further, mainly because it is pure JS, light on the web and works with CSS variables. The next step would be a second spike on a real Android device with the full component, including the bottom sheet, and a performance check on a long list. If the Android app does not need more than the current primitives provide, keeping the current approach is also a supported choice.

Reproduce: `cd spikes/styling && npm ci && npm run measure:web && npm run render-check && npm run measure:android` (Node 26; `render-check` borrows Playwright from `frontend/node_modules`).
