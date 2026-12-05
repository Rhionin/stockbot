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

## Results

Filled in from CI once the builds finish.
