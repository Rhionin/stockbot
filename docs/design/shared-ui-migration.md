# Migrating web components to the shared React Native UI

- Status: In progress. Authority: [ADR-004](adr-004-web-led-react-native-migration.md); library choice: [ADR-002 amendment](adr-002-tamagui-ui-library.md#amendment-2026-12-02-react-native-primitives-not-tamagui-on-the-web-derived-ui).
- Scope: step 2 and the start of step 3 of the [readiness plan](android-readiness-plan.md). No Android shell consumes these components yet.

## How it fits together

The web app renders React Native components through react-native-web. Nothing else about the web app changes: same Vite entry, router, Go serving, and Mantine on every unmigrated screen.

- `frontend/vite.config.ts` aliases `react-native` to `react-native-web` and prefers `.web.ts(x)` files. `frontend/tsconfig.app.json` does the same for types (`moduleSuffixes`) against React Native 0.88's real types. The native twins (files without `.web`) are in the same `include` globs, so `npm run typecheck` checks them against those types too.
- `ui/src/theme` is the theme. Components ask for values by the web app's CSS variable name (`theme.color('--mantine-color-dimmed')`, `theme.length('--mantine-spacing-xs')`, `theme.rem(44)`). On the web each call returns `var(...)`, so a shared component paints with whatever Mantine resolves for the active scheme. On native the same names come from `nativeTheme.generated.ts`, which `frontend/src/sharedUi/nativeTheme.test.ts` generates from `frontend/src/theme.ts` and fails on drift. After changing the web theme or `themeVars.ts`, run `npx vitest --run src/sharedUi/nativeTheme.test.ts -u` in `frontend/`.
- `ui/src/primitives` holds the Mantine replacements: `Text`, `Title`, `Stack`, `Group`, `Button`, `Badge`, `Alert`, `Card`, `Loader`. Props follow Mantine's names (`size`, `c`, `fw`, `gap`, `mt`, `variant`, `color`, `fz`, `lh`, `maw`) so a migration is mostly an import swap. The rendered HTML keeps Mantine's semantics: `p`, `h1`–`h6`, `button type="button"`, `article`, and alerts labelled by their title.
- The web app may import only `@stockbot/ui/primitives` and `@stockbot/ui/theme`. `frontend/src/importBoundary.test.ts` enforces that, and keeps the Tamagui prototype out of those folders.

## Parity gate

`frontend/shared-ui-parity.html` is a dev-only page (Vite builds `index.html` alone, so it never ships). It renders every Mantine usage the primitives replace next to its replacement, under the real theme. `frontend/e2e/shared-ui-parity.spec.ts` compares each pair in both schemes: the text runs (position, size, font, color), painted boxes (including Mantine's `::before`/`::after` paint), pixels, hover color, the keyboard focus ring, and keyboard activation. Add a case to `src/sharedUi/parity/cases.tsx` whenever a primitive gains a prop or a migrated component composes them in a new way.

## Migrating a component

1. Swap the `@mantine/core` import for `@stockbot/ui/primitives` for the pieces the primitives cover. Leave the rest (inputs, menus, modals, drawers, tables) on Mantine in the same file; a partial migration is fine.
2. `onClick` becomes `onPress`. Shared buttons are not form submit buttons: keep `type="submit"` buttons on Mantine until forms are migrated.
3. React Native has no `className`. For each class the component used:
   - CSS that is really the component's own look (min touch size, font, flex sizing) moves into the component's `style`, so Android gets it too. Use `theme.rem(px)` for Mantine-style rem lengths and `webStyle({...})` for properties only browsers have (`overflowWrap`, `wordBreak`).
   - CSS that only makes sense on the web (media queries, sibling or list context, flash animations) stays in the stylesheet and targets `webHook`. `webHook="name"` renders `data-ui="name"`, and the selector becomes `[data-ui~='name']`. Where unmigrated components still use the class, list both selectors.
   - Update tests and e2e locators that used the class to use the same `[data-ui~='name']` selector, keeping what they assert.
4. Run the component's tests, `npx tsc -b`, `npm run lint`, and the parity spec.

## Migrated so far

| Component | Notes |
|---|---|
| `groups/TargetConflictPrompt` | Full |
| `inventory/OpeningBanner` | Full |
| `product/ProvenanceBadge` | Full |
| `queue/ProcessingScanCard` | Full; title size moved from `index.css`, list and flash CSS on `data-ui` |
| `shopping/ZeroForTripNudge` | Full; sizing moved from `App.css` |
| `shopping/ZeroForTripStatusBlock` | Full (its amount editor is still Mantine) |
| `shopping/ProviderPanel` | Full |
| `household/storeApp/KrogerAppCopyRow` | Full; grid row became a flex row |
| `household/DevicesPage` | Layout, title, and buttons; dialogs still Mantine |
| `household/ScannersSection` | Layout, copy, alert, and buttons; dialogs still Mantine |
| `settings/SettingsPage` | All but the rule `Select` |
| `diagnostics/DiagnosticsPage` | All but the tables |
| `queue/StockOutInstanceSelector` | Loading, error, and empty states; the radio group is still Mantine |
| `queue/BatchReviewPanel` | All but the visually hidden heading |
| `restock/SuggestionsPage` | All but the back link and checkboxes |

## Evidence (2026-12-02)

- Parity spec: every case matches Mantine in light and dark (text runs, painted boxes, pixels at under 0.2% differing), plus hover, keyboard focus ring, and Enter/Space activation.
- Real routes: `/settings`, `/settings/categories`, `/devices`, `/household`, `/shopping`, and `/` captured at 1280 and 390 px wide in both schemes on master and on this branch, against a fresh seeded server: 0 differing pixels in all 24 pairs.
- Unit tests: all 1,497 frontend tests pass.
- e2e: the specs covering the migrated surfaces pass, except failures that reproduce on master in the same local environment (`build-footer` inventory scan, `restock-targets` OS-scheme scan, `stock-out-oldest`, and the `focus-ring-a11y` household-name strict-mode locator).
- Production bundle: JavaScript grows from 422.1 KB to 452.7 KB gzip (+30.6 KB, +7%), almost all of it the one-time react-native-web runtime. CSS is unchanged. Mantine stays in the bundle until its last use goes.

## Known gaps

- Not yet on device: native rendering is type-checked, not run. The Android shell is a later, separate decision (ADR-004).
- Primitives still missing for the next slices: text input, checkbox, radio, select, modal/drawer, menu, and anchors that route.
- On the web, `Button` sets the DOM `disabled` attribute itself and reads its latest props when pressed. react-native-web updates Pressable's press handler in a passive effect, which dropped a retry click that landed right after the button re-enabled (`offlineNotice.test.tsx` caught it).
- Shared buttons render the label inside a `div` (React Native `Text`); Mantine used `span`s. Browsers and screen readers treat them the same.
