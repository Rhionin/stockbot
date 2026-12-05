# Spike: Tamagui 3 vertical slice (measurement only, draft)

- Status: In progress. Does not change [ADR-004](adr-004-web-led-react-native-migration.md) or [ADR-005](adr-005-react-native-primitives-shared-ui.md). The decision stays with CJ.
- Follows [spike-styling-tamagui-vs-unistyles.md](spike-styling-tamagui-vs-unistyles.md) (draft PR #846).
- Code: `spikes/tamagui-slice/`. CI: `.github/workflows/spike-tamagui-slice.yml` builds both APKs and the web probes, so nothing heavy runs locally.

## Question

Can Tamagui 3 sit under the app's shared primitives, with the same props on web and Android, and does it earn its cost? CJ set the bar: it has to look okay in its own way, not match the current look.

## What it builds

One demo screen shaped like the scan queue (filter field, tabs with count badges, 200 cards with badges and buttons, a detail sheet, toasts, a light and dark switch), written once against a small kit of components. Two kits implement it:

- `current`: the app's shared primitives (`ui/src/primitives`), unchanged. This is also their first run on a device.
- `tamagui`: Tamagui 3, themed from `ui/src/theme/nativeTheme.ts`, so colors and sizes stay defined once.

Each kit builds as a sideloadable arm64 APK (`app.stockbot.spike.current`, `app.stockbot.spike.tamagui`, so both install together) and as a web page.

## Results (CI run 47472997771, Tamagui 3.3.3)

Both APKs and all three web builds succeeded in GitHub Actions. Nothing here has run on a device yet; that is the next step (see the checklist below).

### Size

| | current | Tamagui | difference |
|---|---|---|---|
| Web JS, gzip | 121.7 KB | 183.8 KB | +62.1 KB |
| Web CSS, gzip | 5.1 KB | 0 KB | -5.1 KB |
| Web total, gzip | 126.8 KB | 183.8 KB | +57.0 KB (+45%) |
| Web, compiler on | n/a | 183.7 KB JS + 0.6 KB CSS | extraction saved almost nothing |
| Android APK file (arm64, debug-signed, not minified) | 20 MB | 21 MB | +1.0 MB (+4.4%) |
| Android download (zipped artifact) | 9.18 MB | 9.65 MB | +0.47 MB (+5%) |
| Hermes JS bundle in the APK | about 1.3 MB | 2.33 MB | about +1.0 MB |

The web numbers include React DOM and react-native-web in both. The Tamagui web build needs no stylesheet of its own; `current` ships `theme.css`.

### Web behavior (Chromium on a CI runner, so compare kits, not absolutes)

| Probe | current | Tamagui |
|---|---|---|
| 200-row scroll for 4 s: average frame, slow frames | 16.8 ms, 1 of 239 | 16.6 ms, 1 of 241 |
| Theme switch to paint (average of 10) | 80.4 ms | 46.7 ms |
| 200-row list mount to paint | 20.1 ms | 27.9 ms |

Scrolling is a tie. The theme switch is faster on Tamagui. Mounting the list is slightly slower. A local run on a different machine showed the same ordering.

### Build findings

- **The compiler works on Vite 8.** The "module is not defined" failure in ADR-002 came from an absolute `react` alias in the Vite config. With `resolve.dedupe` instead, `@tamagui/vite-plugin` builds. It extracted only 0.6 KB of CSS and left the JS unchanged, so it is no help to this screen.
- **Sheet API changed in 3.3.** There is no `Sheet.Frame`; a sheet is `Overlay`, `Handle` and `Container` with a `Background`. Examples written for older versions fail with "Element type is invalid".
- **The animation driver is per platform.** The React Native driver throws on web; the web needs `@tamagui/animations-css/extras`. The kit has two small files for this.
- **The web needs `process.env.TAMAGUI_TARGET="web"`** or Tamagui style props leak into the DOM. A dev-build warning about `pressStyle` on a DOM element remains without the compiler; it was cosmetic here, but it was not traced.
- **Token keys cannot be named `true`.** Tamagui reserves it for component defaults.
- **Theme in one place.** The Tamagui theme is generated from `nativeTheme.ts` (every `--stock-*` color becomes a theme key), so colors and sizes are still defined once. With Tamagui on the web, `theme.css` could in principle be dropped; that was not tried.
- **First native run of the current primitives.** The shared toast host positions itself with web-only styles, so on a device it needs a frame to sit in (the `current` kit supplies one). That is a gap in the shared primitives either way.

### How it looks

On web the Tamagui screen looks fine in its own way: slightly lighter type, softer badges, same teal buttons. Screenshots are in the CI web report. Two rough edges were fixed (the filter field fell back to a serif font; tab badges crowded the labels). Parity with the current look was not a goal.

## On-device results (CJ's Android phone, one run each, 2026-12-05)

| Probe | current | Tamagui |
|---|---|---|
| Scroll 4 s: average frame | 16.9 ms | 18.4 ms |
| Scroll: p95 frame | 18.6 ms | 32.0 ms |
| Scroll: worst frame | 73.1 ms | 105.4 ms |
| Scroll: slow frames (over 25 ms) | 2 of 237 | 32 of 218 |
| Theme switch to paint | 76.1 ms | 253.3 ms |
| List mount to paint | 70.5 ms | 127.3 ms |

No crashes, and everything worked in both. On a device Tamagui is slower on every probe, the opposite of the web, where its theme switch was faster. Caveats: one run each; the frame numbers are JS-thread gaps, not UI-thread frames; the Tamagui kit is a straightforward first pass (inline style props, no Babel plugin for native, no build-time flattening), so this is not its best case.

## Against the agreed gates

| Gate | Result |
|---|---|
| Web parity with the current look | Waived by CJ: looking okay is enough |
| Web cost, at most +25 KB gzip | **Not met:** +57 KB gzip. CJ said size matters less because it is cacheable |
| Compiler builds in CI and extracts more than a toy | Builds; extraction is negligible on this screen |
| Android scroll no worse than plain React Native, no crashes | **Not met:** 32 of 218 slow frames against 2 of 237, p95 32 ms against 18.6 ms. No crashes |
| Theme defined in one place | Met for native and web; `theme.css` becomes optional |
| Fewer per-platform twins | Met for this slice: the kit has none for its eight components, only the animation driver pair |
| No native modules | Met: Tamagui 3 is pure JS. The only extra dependency is `react-native-safe-area-context`, in both APKs |

## Reading so far

The size cost is real on web (+57 KB gzip) and modest on Android (+0.47 MB download, +1.0 MB installed). One set of components runs on both platforms without per-platform twins. But on the device the first-pass Tamagui kit is clearly slower than the current primitives: about 16 times as many slow frames while scrolling, a theme switch 3.3 times slower, and a list mount 1.8 times slower. Since the Android app is meant to matter more than the web, that fails the scroll gate. A fair second look would need the native Babel plugin and `styled()` components, repeated runs, and a second candidate (Unistyles, which is built for native) on the same screen.

## Device checklist

Install both APKs (`Spike Current` and `Spike Tamagui`; they use different package names, so both stay installed). On each:

1. Tap **Scroll 4 s** and note the line under the button: average, p95 and worst frame, and the slow-frame count (a frame over 25 ms).
2. Tap **Theme ×10** and **Remount list** and note the milliseconds.
3. Scroll by hand. Does it feel the same in both?
4. Tap **Details** on a row. Does the sheet (Tamagui) or modal (current) open, close and respond to a swipe down or a tap outside?
5. Tap the filter field. Does the keyboard cover anything? Switch tabs.
6. Tap **Confirm** and check the toast.
7. Switch to dark mode with the button, then with the phone's own setting.
8. Screenshot each, and note any crash.

The numbers appear on screen, so a screenshot is the result. Download from the workflow run: the `apk-current` and `apk-tamagui` artifacts (kept 14 days).
