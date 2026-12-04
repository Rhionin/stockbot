# Migrating web components to the shared React Native UI

- Status: In progress. Authority: [ADR-004](adr-004-web-led-react-native-migration.md); library choice: [ADR-005](adr-005-react-native-primitives-shared-ui.md), formerly the [ADR-002 amendment](adr-002-tamagui-ui-library.md#amendment-2026-12-02-react-native-primitives-not-tamagui-on-the-web-derived-ui).
- Scope: step 2 and the start of step 3 of the [readiness plan](android-readiness-plan.md). No Android shell consumes these components yet.

## How it fits together

The web app renders React Native components through react-native-web. Nothing else about the web app changes: same Vite entry, router, and Go serving. Every screen and the app frame now render through the primitives; Mantine remains only as the source of the theme (below).

- `frontend/vite.config.ts` aliases `react-native` to `react-native-web` and prefers `.web.ts(x)` files. `frontend/tsconfig.app.json` does the same for types (`moduleSuffixes`) against React Native 0.88's real types. The native twins (files without `.web`) are in the same `include` globs, so `npm run typecheck` checks them against those types too.
- `ui/src/theme` is the theme. Components ask for values by the web app's CSS variable name (`theme.color('--mantine-color-dimmed')`, `theme.length('--mantine-spacing-xs')`, `theme.rem(44)`). On the web each call returns `var(...)`, so a shared component paints with whatever Mantine resolves for the active scheme. On native the same names come from `nativeTheme.generated.ts`, which `frontend/src/sharedUi/nativeTheme.test.ts` generates from `frontend/src/theme.ts` and fails on drift. After changing the web theme or `themeVars.ts`, run `npx vitest --run src/sharedUi/nativeTheme.test.ts -u` in `frontend/`.
- `ui/src/primitives` holds the Mantine replacements: `Text`, `Title`, `Anchor`, `Stack`, `Group`, `Button`, `Badge`, `Alert`, `Card`, `Loader`, and the form controls `Form`, `TextInput`, `PasswordInput`, `RadioGroup`/`Radio`, and `Checkbox`. Props follow Mantine's names (`size`, `c`, `fw`, `gap`, `mt`, `variant`, `color`, `fz`, `lh`, `maw`) so a migration is mostly an import swap; text fields take `onChangeText` (React Native's) instead of an event. The rendered HTML keeps Mantine's semantics: `p`, `h1`–`h6`, `button`, `a href`, `article`, `form`, labelled `input`s, and alerts labelled by their title.
- The web app may import only `@stockbot/ui/primitives` and `@stockbot/ui/theme`. `frontend/src/importBoundary.test.ts` enforces that, and keeps the Tamagui prototype out of those folders.

## Form controls

React Native Web's `TextInput` does not forward `name` or `required`, and a browser `<form>` only works when the form, its fields, and its submit button are real elements. So:

- `Form` renders a real `<form>`. Enter submits, the browser validates `required` fields, and password managers see a sign-in form. `onSubmit` runs once per submit.
- `Button submit` is `type="submit"` on the web (the browser submits; a loading or disabled button blocks it). On native there is no browser form, so a submit `Button` calls the enclosing `Form`'s `onSubmit`. Keep other buttons plain: they are `type="button"` and never submit.
- `TextInput` and `PasswordInput` put `name`, `required`, `autocomplete`, and `type` on the DOM `<input>` (through `useDomAttributes`, which does nothing on native) and link the label with `<label for>`. `PasswordInput`'s toggle keeps focus in the field and stays out of the tab order, as Mantine's did.
- `RadioGroup` and `Radio` take a `description` (a quieter line that describes them).
- `RadioGroup`/`Radio` follow the ARIA radio pattern: one tab stop (the selected radio, or the first), arrow keys move and select, and pressing the label text or the space around the circle selects too. They are `role="radio"` elements, not `<input type="radio">`; tests find them by role.
- `touch` on a field or radio is the invite page's phone rule (a literal 44px minimum height, with the radio row and password toggle to match). Use `useNarrow()` to switch it on at Mantine's `sm` breakpoint.
- A surface can recolor its shared buttons from CSS: a rule on `[data-ui-variant='light']` sets `--ui-button-color` and `--ui-button-bg`, and the button falls back to its variant colors (see `restock.css`). Hover keeps the variant's hover color.
- `Checkbox` is `role="checkbox"` with `onChange(checked)` (not an event). A surface can darken its unchecked border for contrast by setting `--ui-checkbox-bd` (see `restock.css` and `groups.css`). Tests click it with `fireEvent.click` (React Native Web updates after the event, so a bare `element.click()` followed by a synchronous assertion does not see the change) and check `aria-disabled` rather than `toBeDisabled()`.
- `Modal` is a `role="dialog"` named by its title (`aria-labelledby`), portaled to `document.body` (or `portalTarget`). It closes on Escape, the close button (`aria-label="Close"`), and a press on the overlay (`closeOnClickOutside={false}` turns that off); Tab stays inside, page scroll is locked, and focus returns to what opened it. Width follows `size` (`xs` 320 to `xl` 780). On native it is React Native's `Modal`.
- `Modal` also takes `fullScreen` (the pairing dialog on a narrow phone), `closeLabel`, and `closeWebHook`/`titleWebHook`/`bodyWebHook`. A `Button autoFocus` is where focus lands when the dialog opens. The header is a `div`, not a `<header>`, so a dialog adds no second banner landmark. Its parts carry `data-ui` names (`modal-root`, `modal-overlay`, `modal`, `modal-header`, `modal-title`, `modal-close`, `modal-body`) for print CSS and e2e.
- `Drawer` is the same dialog frame (`drawer-*` names) as a bottom sheet or a right-hand panel, `size` `xs` to `xl`, capped at the viewport. Mantine's `size="auto"` was not a size: it fell back to full height, so the shared Drawer has no `auto`.
- `Menu` is the ARIA menu button. Its `target` is a function that gets the trigger's props (`ref`, `onPress`, `aria-haspopup`, `aria-expanded`, `aria-controls`), so any pressable can open it. The dropdown is portaled and placed below the trigger (above when there is no room), and focus moves to the first item when a user opens it. Arrow keys, Home and End move between items; Escape and a press outside close it and return focus. `MenuItem to="/path"` is a real link (`<a href>`) that moves through the app's router; `color` and `disabled` follow Mantine's. `dropdownWebHook` names the dropdown for CSS (`bin-member-menu`).
- `ActionIcon` (with `ref`, `stopPointerDown`, and the `--ui-action-icon-color`/`--ui-action-icon-bg` overrides), `CloseButton`, `UnstyledButton`, `VisuallyHidden`, and `Tooltip` (web only; native shows the child alone) cover the small pieces. `Text span` is an inline run that keeps its parent's size.
- Routing: `Anchor to` and `MenuItem to` navigate through `NavigationProvider`, which `App.tsx` wires to react-router (`sharedUi/RouterNavigation.tsx`). Without a provider (a test under a bare `MemoryRouter`), they are plain links.
- `Button` also reads `--ui-button-bd`, `--ui-button-hover`, and `--ui-button-fw`, so a surface such as `.shelf-select` can restyle it from CSS.
- `Select` is the browser's own `<select>` on the web, in the field style (label, description, error, a chevron), not a copy of Mantine's dropdown: the list is the platform picker, a system sheet on a phone. On native it opens the options in a sheet. `value` is a string or `null`; `placeholder` shows while nothing is chosen, and `allowDeselect` lets the person pick it again to clear the choice. Its role is `combobox`; tests choose with `fireEvent.change(select, { target: { value } })` or Playwright's `selectOption({ label })`, and read the choice with `toHaveDisplayValue` (the DOM value is the option's value, not its label). It is exempt from pixel parity by choice.
- `NumberInput` is a `TextInput` that takes digits only (and a point when `allowDecimal`), brings up the number keyboard, steps with the arrow keys and its step buttons (`hideControls` hides them), and pulls an out-of-range number into range on blur (`clampBehavior="none"` leaves it). `onChange` gets a number, `''`, or the text while it is not yet one ("1."); `onBlur` gets the field's text. It stays a `textbox`.
- `TextInput` (so `NumberInput` too) takes `onBlur`, `onFocus`, `onKeyDown(key, preventDefault)`, `autoFocus`, `inputMode`, `enterKeyHint`, `aria-invalid`, `aria-describedby` (added to its own), and a `ref` with `focus()`/`blur()`. An `aria-label` names the field even when it also has a visible label, as Mantine's did.
- `SegmentedControl` is a `radiogroup` of `radio` segments: one tab stop, arrow keys move the choice. `fullWidth` stretches it; `touch` raises each segment to 44px.
- `Switch` is `role="switch"` with `onChange(checked)`; the whole row (track and label) toggles it.
- `webHook`/`inputWebHook` give e2e tests and web-only CSS a stable `data-ui` name. The radio group, row, and label carry `radio-group`, `radio-row`, and `radio-label` themselves.

## Layout primitives

- `Table` renders a real `<table>` (`TableHead`, `TableBody`, `TableRow`, `TableHeader`, `TableCell`) with Mantine's spacing and row borders; the borders are CSS on `[data-ui~='table']`, so a page can turn rows into cards in a media query (`.shopping-entries`). `TableCell dataLabel` renders `data-label` for those card layouts. Native draws rows of views.
- `Collapse expanded` hides its content (and `aria-hidden`s it) without unmounting; `keepMounted={false}` unmounts it. There is no height animation.
- `SimpleGrid cols spacing` is CSS grid on the web and percentage-width rows on native. `Skeleton` is an `aria-hidden` placeholder that fades (not under reduced motion).
- `Card` replaces Paper too: `surface="paper"` paints the body color (a Card sits a shade lighter in the dark scheme). `role` can be `listitem` or `region`.
- `Button to="/path"` is a link (`<a href>`): a plain click moves through the app's router, a modified click is left to the browser, and a disabled link does nothing. Pressable supplies its own `onClick`, so the link listens on the element itself (`useDomEvent`).
- `Button busy` refuses presses and sets `aria-busy` and `data-busy` without the disabled look (Mantine's `data-loading` with a custom label). The label carries `data-ui-label`, so a page can let it wrap (`.shopping-toolbar` on a phone) and a test can measure it. The button's own `color` is its ink, so `currentColor` children and contrast probes read it.
- A `Loader` without an `aria-label` is decorative (`aria-hidden`); with one it is a `progressbar`.

## Pickers and grouping

- `Tabs` is Mantine's default (underline) tab bar: a labelled `tablist` of `tab`s with roving `tabIndex`, arrow, Home and End keys, and `grow` for equal widths. There are no panels: the page renders the view for `value`. A page recolors the active tab through `--ui-tab-active-color`, `--ui-tab-active-bg`, `--ui-tab-active-bd` and `--ui-tab-active-weight` (the scan queue's blue and orange). A tab's `rightSection` holds a count `Badge`; mark it `aria-hidden` so the tab's name stays its label.
- `Combobox` is the searchable picker: the shared `TextInput` as a `combobox` that owns a `listbox`, with `aria-activedescendant` for the highlight, Enter to pick, Escape to close. It opens on focus, a click or typing, and closes on blur. The list is not portaled; it carries `data-ui="combobox-dropdown …"` (`dropdownWebHook`), so a page can pin it above or below the field (`.scan-link-search`). The listbox has no name of its own, so `getByLabelText` finds only the field.
- `Avatar` shows a picture, or light gray initials when there is none or it fails to load. It is decorative.
- `Fieldset` is a real `<fieldset>` and `<legend>` on the web (a named `group` on native), with Mantine's default padding unless `padding` is given.
- `Alert icon` puts a 20px icon left of the message. `Badge` and `Text` take `aria-hidden`.
- `NumberInput` without `allowDecimal` keeps the whole part of a typed or pasted decimal (`2.5` becomes `2`), as Mantine did; a lone point is still refused.

## Shell, theme and toasts

- There is no `MantineProvider`. `ui/src/theme/theme.generated.css` holds every `--mantine-*` variable for both schemes (Mantine's defaults plus `frontend/src/theme.ts`'s contrast fixes) and the page baseline. `frontend/src/sharedUi/themeStylesheet.test.tsx` generates it from Mantine's own provider output and fails on drift; after changing `theme.ts`, run `npx vitest --run src/sharedUi/themeStylesheet.test.tsx src/sharedUi/nativeTheme.test.ts -u` in `frontend/`. `main.tsx` imports it.
- The color scheme follows the system setting, unless `localStorage['mantine-color-scheme-value']` holds `light` or `dark` (the key Mantine used; the e2e specs pin a scheme with it). `frontend/public/color-scheme.js` sets `data-mantine-color-scheme` on `<html>` before first paint and on every change; it is a file of its own because the CSP allows no inline script, and `src/colorScheme.ts` (called from `main.tsx`) does the same from the bundle in case that script did not load. The variable and attribute names keep their `mantine` spelling so migrated and unmigrated CSS agree; renaming them is a mechanical change for later.
- The app frame is a plain `div.app-shell` with a fixed `header` and a scrolling `main` (`data-ui="app-shell-main"`). `App.css` sets `--app-shell-header-height` (7rem on phones, 3.5rem from 48em; rem, so 105px and 52.5px at the app's 15px root) and `--app-shell-padding` (xs, then md).
- Toasts are `showToast`, `hideToast` and `cleanToasts` plus one `<ToastHost />` at the root. A toast has an optional title, a message (text or elements), a `color` for the accent bar, `autoClose` (4000ms; `false` keeps it), `position` (`bottom-right`, or `top-center`), `onOpen`/`onClose`, and a `webHook`. It is `role="alert"` with a "Dismiss notification" button, pauses its timer under the pointer or focus, and replaces an open toast with the same `id`. Five show at once; later ones wait. `cleanToasts` drops all without `onClose` (tests call it between cases).

## Shell and focus

- `Burger` is the three-line menu button that turns into an X when `opened`; it is a transparent `ActionIcon`, so it takes a `Menu` target's props and recolors through `--ui-action-icon-color`. `Indicator` pins an `aria-hidden` count pill to a child's top-right corner; `disabled` hides it.
- `Menu` reports opening and closing through `onOpenChange` (not on first render), and a `MenuItem` takes a `rightSection` (the app menu's suggestion count).
- `Text`, `Title` and `Button` take a `ref` whose `focus()` moves focus there (`FocusHandle`). `focusable` puts `tabindex="-1"` on text so code can focus it without adding a tab stop; `dialogAutoFocus` marks the text a shared `Modal` focuses first.
- `TextInput` takes `readOnly`. A surface recolors field errors by setting `--ui-field-error` (the Kroger dialog uses red text for contrast). `PasswordInput` can be controlled (`visible`, `onVisibilityChange`) and names its toggle with `toggleLabel`.

## Parity gate

`frontend/shared-ui-parity.html` is a dev-only page (Vite builds `index.html` alone, so it never ships). It renders every Mantine usage the primitives replace next to its replacement, under the real theme. `frontend/e2e/shared-ui-parity.spec.ts` compares each pair in both schemes: the text runs (position, size, font, color), painted boxes (including Mantine's `::before`/`::after` paint), pixels, hover color, the keyboard focus ring, and keyboard activation. Add a case to `src/sharedUi/parity/cases.tsx` whenever a primitive gains a prop or a migrated component composes them in a new way.

## Migrating a component

1. Swap the `@mantine/core` import for `@stockbot/ui/primitives` for the pieces the primitives cover. Leave the rest (inputs, menus, modals, drawers, tables) on Mantine in the same file; a partial migration is fine.
2. `onClick` becomes `onPress`. A button that submits a form becomes `<Button submit>` inside a `<Form onSubmit>`; the handler takes no event, so drop `event.preventDefault()`.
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
| `restock/SuggestionsPage` | All but the back link and checkboxes |
| `product/ProductEditor` | Full |
| `groups/GroupGoalStatusCard` | Full; the 44px fix buttons moved into styles |
| `household/OperatorHouseholdStatBlock` | Full (its stat lines are plain markup the tests read) |
| `queue/QrScanCard` | Buttons only; the card markup is web CSS |
| `restock/TargetCard` | Buttons and actions row; recolored through the button override variables |
| `restock/undo` | The toast's Undo button |
| `restock/SuggestionsPage` (checkboxes) | Now complete except the back link |
| `queue/ScanQueuePage` | Full except its toasts (`@mantine/notifications`, which waits for the shell). The view tabs are shared `Tabs grow` with count badges |
| `queue/ScanSessionCard` | Full (`Card role="region"`) |
| `queue/ScanEntryCard` | Full. A flagged entry's `article` wraps a shared `Card` (`scan-entry-card-box`), so the flash and highlight classes stay on the `article`; the product-link search is the shared `Combobox`; the unit count is a borderless `NumberInput` |
| `queue/FlaggedEntryResolver` | Full: `Combobox` search and a `Fieldset` for the new product |
| `scanner/CameraScanner` | Full; the manual barcode row is a shared `Form` |
| `shell/ServerNoticeBanner` | Full: `Alert` with an icon |
| `inventory/ItemRow`, `product/ContributeFields`, `groups/AddToGroup`, `groups/InboxPage` | Their checkboxes |
| `auth/AccountLoginPage` | Full: form, fields, and link. The page shell (`main`, card, logo) is still web CSS |
| `auth/SetupPage` | Full, including the recovery flow |
| `auth/ResetPasswordPage` | Full |
| `auth/InviteAcceptPage` | Full, with the phone touch targets; the e2e helpers accept either Mantine's or the shared controls' parts |
| `inventory/WipeInventoryDialog` | Full: modal, form, fields, buttons |
| `inventory/AddInstanceModal` | Full, including the date field (`TextInput type="date"`) |
| `restock/StopDialog`, `household/storeApp/StoreLinkPreStepDialog`, `RemoveStoreAppDialog` | Full |
| `household/PairingDialog`, `WallBarcodeSheetModal` | Full; print CSS in `kitPrint.css` targets the `modal-*` hooks. The narrow-phone check reads `useWindowDimensions` instead of Mantine's `useMediaQuery` |
| `inventory/AddItemSheet`, `AddToGroupSheet`, `queue/FindItemSheet` | Full: shared `Drawer`, fields, and the `SheetChoice` rows |
| `inventory/InventoryPage` | The suggestions drawer; the rest of the page is still Mantine |
| `inventory/ItemRow`, `GroupRow`, `restock/CategoryPage`, `RestockSettings` | Their row menus (`RowMenuButton` in the inventory rows) |
| `household/HouseholdPage`, `HouseholdsPage`, `deviceScannerShared`, `queue/StockOutInstanceSelector` | Their radio groups; `StockOutInstanceSelector` is now full |
| `queue/BatchReviewPanel`, `scanner/BarcodeInputField`, `groups/InGroupInlineAlert`, `shopping/ShoppingListEditedTag` | Full |
| `settings/SettingsPage`, `restock/SuggestionsPage`, `restock/TargetEditor`, `scanner/ScanDirectionToggle` | Full |
| `groups/RulePicker`, `Seesaw`, `GroupGoalEditor`, `InboxPage`, `GroupedProductSettings` | Full |
| `product/NetSizeFields`, `ContributeFields`, `SupplyOverride` | Full |
| `household/HouseholdSwitcher`, `inventory/GroupSelectBar`, `inventory/ItemRow`, `shopping/ChangeAmountWithSkipConfirm` | Full |
| `shopping/ShoppingListPage` | Its selects and number fields; the rest of the page is still Mantine |
| `household/storeApp/KrogerAppSetupModal` | Full: both dialogs are the shared `Modal` (full screen at 600px and below), with shared fields, alert, collapse and focus handles |
| `shell/AppMenu` | Full: shared `Menu`, `Burger` and `Indicator`; the suggestion count is a `rightSection` badge |
| `shopping/ShoppingListPage`, `ProvisionButton`, `ProvisionResultPanel`, `TripBuyPicker` | Full; the toolbar grid, the entries table's phone and wide card layouts, and the result panel moved to `data-ui` hooks in `App.css` |
| `inventory/InventoryPage`, `GroupRow`, `ItemInstanceList` | Full |
| `groups/GroupDetailPage`, `BinMark`, `AddToGroup` | Full; the member menu is the shared `Menu` (`bin-member-menu`) |
| `history/HistoryPage`, `LedgerPage` | Full |
| `household/HouseholdsPage`, `HouseholdPage`, `deviceScannerShared`, `storeApp/StoreAppSection` | Full; the admin retry is `Button busy` |
| `restock/CategoryPage`, `RestockSettings`, `diagnostics/DiagnosticsPage`, `settings/ScanAlertSetting`, `build/BuildStamp` | Full |

## Evidence (2026-12-02)

- Parity spec: every case matches Mantine in light and dark (text runs, painted boxes, pixels at under 0.2% differing), plus hover, keyboard focus ring, and Enter/Space activation.
- Real routes: `/settings`, `/settings/categories`, `/devices`, `/household`, `/shopping`, and `/` captured at 1280 and 390 px wide in both schemes on master and on this branch, against a fresh seeded server: 0 differing pixels in all 24 pairs.
- Unit tests: all 1,497 frontend tests pass.
- e2e: the specs covering the migrated surfaces pass, except failures that reproduce on master in the same local environment (`build-footer` inventory scan, `restock-targets` OS-scheme scan, `stock-out-oldest`, and the `focus-ring-a11y` household-name strict-mode locator).
- Production bundle: JavaScript grows from 422.1 KB to 452.7 KB gzip (+30.6 KB, +7%), almost all of it the one-time react-native-web runtime. CSS is unchanged. Mantine stays in the bundle until its last use goes.

## Evidence (2026-12-03, form controls and sign-in pages)

- Parity spec: 9 tests, all passing. New cases cover the text input (label, required, filled, placeholder, description and error, disabled, touch), the password input (sizes, required, disabled), the radio group (checked and disabled), and the anchor, in both schemes. Behavior checks compare the focused and error borders and the keyboard focus ring on radios with Mantine's.
- Sign-in pages: login, login with an error, login with the password revealed and a focused field, setup, setup recovery, reset, and the invite page (start and join, with a radio selected) at 1280 and 390 px in both schemes, on master and on this branch: 0 differing pixels in all 36 pairs.
- e2e: all 29 `admin-server-households` tests (including the invite page's 44px touch targets, tap points, and 125% text), `stage1-household`, and the notice and offline specs pass.
- Unit tests: 1,514 frontend tests pass (17 new in `sharedUi/controls.test.tsx`: attributes, validation, submit, the password toggle, radio keyboard behavior, the anchor). `mobile/` type-check, lint, and Jest pass with the native twins.
- Production bundle against master (which already carries react-native-web): JavaScript 453.0 KB to 459.0 KB gzip (+6.1 KB, +1.3%); CSS 52.3 KB to 52.0 KB. The parity page is not in the build.
- A bug the e2e run caught: the first `Anchor` called `Linking.openURL` on press as well as rendering an `<a href>`, which opened a second tab on the web and left the first one throttled in the background. The anchor now leaves navigation to the browser on the web; `controls.test.tsx` locks that.

## Evidence (2026-12-04, select, number input, segmented control, switch)

- Parity spec: 9 tests pass in both schemes, with new cases for the switch (on and off), the segmented control, and the number input. The select is left out of pixel parity by choice: it is the browser's own control.
- Unit tests: 1,560 frontend tests pass, 10 new in `sharedUi/choiceControls.test.tsx` (number entry, refusal of letters, clamping on blur, arrow-key steps, select values and deselect, segmented-control keyboard focus, switch toggling and disabled).
- e2e: households, group goal and page, group restock and suggestions, Kroger store app and v5.3 flows, product groups, shopping list and zero-for-trip, stage 1, and target editor specs pass locally (89 tests). `restock-targets`' theme test fails locally on master too, at its scanner-mode reset, before any migrated control is touched.

## Evidence (2026-12-04, layout primitives and 21 screens)

- Parity spec: 9 tests pass in both schemes, with new cases for the table and Paper as `Card surface="paper"`. Mantine's `SimpleGrid` (it injects a `<style>` element) and `Skeleton` (painted with pseudo-elements) do not line up structurally, so `sharedUi/layoutPrimitives.test.tsx` covers them instead.
- Unit tests: all frontend tests pass, 11 new in `sharedUi/layoutPrimitives.test.tsx` (collapse hiding and unmounting, table semantics and `data-label`, skeleton, grid columns, decorative loader, link navigation, modified and disabled clicks, busy refusal, the label hook).
- e2e: shopping export result, theme layout (toolbar stacking at 320 and 359 px with 125% text), contrast, admin households, stage 1, group page and suggestions, group restock, inventory shelf, Kroger store app and v5.3, product groups, diagnostics, build footer, and parity pass locally. `restock-targets`' theme test still fails locally on master too.
- A bug the unit tests caught: the first `Button to` passed `onClick` through Pressable, which replaced it, so a link did a full page load instead of moving through the router.

## Evidence (2026-12-04, pickers and the scan queue)

- Parity spec: 9 tests pass in both schemes, with new cases for tabs and the fieldset. They caught two drifts that were then fixed: Mantine's tabs are regular weight (the scan page's bold active tab is its own override), and its 2px tab line rounds to 1px at the app's 0.9375 scale, so the shared bar draws the line as a box under the tabs (as Mantine's `::before` does) instead of a border plus a negative margin. The fieldset now keeps the browser's 2px side margin and legend padding, and Mantine's default padding.
- Unit tests: all frontend tests pass, 12 new in `sharedUi/pickerPrimitives.test.tsx` (tab semantics and keys, combobox open/close, keyboard highlight and submit, press, Escape, empty message, avatar initials and picture, fieldset group, alert icon, hidden badge, whole-number input).
- e2e: the scan queue family (backfill, flagged resolution, link search dropdown, nothing on hand, rescan order, confirm toast, queue scroll and pins, tab counts, stock in), contrast, theme layout, and parity pass locally (165 tests). `resetToStockIn` now waits for the page's requests to settle before it reads the mode: the queue shows stock-in until the scanner config arrives, so a server left in stock-out by the previous spec could skip the switch.

## Evidence (2026-12-04, Kroger setup dialog and app menu)

- Unit tests: all frontend tests pass (1590), 7 new in `sharedUi/shellPrimitives.test.tsx` (burger and menu open/close reporting, menu item right section, indicator, focus handles on heading, status and button, dialog autofocus mark, read-only field, error color hook, controlled password toggle). The store-app tests now find the secret's error through `aria-describedby` and check that the dialogs add no `header` landmark.
- e2e: Kroger store app and its v53 UX, contrast, theme layout (including the header menu at 320px), household admin, stage 1 household, pairing barcode print, and parity pass locally (237 tests).

## Evidence (2026-12-04, theme, app frame and toasts)

- Unit tests: all frontend tests pass (1603). New: `sharedUi/toast.test.tsx` (show, auto-close, pause under the pointer, replace by id, hide, `onOpen`/`onClose`, `cleanToasts`, stacks and the five-at-a-time limit, web hook), `colorScheme.test.ts` (system scheme, changes, the stored override), and `sharedUi/themeStylesheet.test.tsx` (the generated stylesheet). 70 test files lost their `MantineProvider` wrapper.
- e2e: theme layout, contrast, focus ring, error red, primary teal, parity, scan confirm toast, scan queue scroll, admin households, backfill, nothing on hand, batch partial banner, find item and offline notice pass locally. The scheme-sensitive specs caught that the specs pin a scheme through Mantine's `mantine-color-scheme-value` storage key (now honored), and that the wordmark and toast selectors had to move to `data-ui` hooks.
- Production bundle against the last measure (which carried all of Mantine): JavaScript 459.0 KB to 373.8 KB gzip (-85 KB, -19%); CSS 52.0 KB to 22.3 KB gzip.
- Dead Mantine selectors left in the CSS were removed. Two of them hid real regressions that are now fixed: the suggestion buttons' 44px touch target and full-width primary button (`suggestion-actions`) pointed at classes the shared `Button` does not render.

## Known gaps

- Not yet on device: native rendering is type-checked (`frontend/tsconfig.native.json`, part of `npx tsc -b`, resolves each primitive to its native twin), not run. `sharedUi/colorLiteralRatchet.test.ts` keeps hex and `rgba()` literals out of `ui/`. The Android shell is a later, separate decision (ADR-004).
- Mantine is still a dev dependency: `frontend/src/theme.ts` is written against its `createTheme` and `v8CssVariablesResolver`, which the theme generators and `theme.test.ts` use, and the parity page renders real Mantine beside each primitive. Dropping it entirely means freezing the generated stylesheet and retiring the parity page, a later decision.
- The `--mantine-*` variable names and the `data-mantine-color-scheme` attribute are still what CSS and the primitives read (about 1,100 uses).
- The household switcher was a Mantine dropdown and is now a native select: the e2e check that a long name is cut off measures the name against the field instead of reading `scrollWidth`, which a select does not report.
- The sign-in pages' shells (`main`, card, logo, gradient) are still web CSS; Android needs its own container around the shared form.
- Native stand-ins: the password toggle shows the words Show/Hide on native, and the radio dot is a view. An icon choice belongs with the Android shell decision.
- Three Mantine quirks were dropped on purpose: the password field now takes the same focus border as every other field in the dark scheme, the invite page's password toggle is the standard size (24px, not 28px), and a focused field with an error stays red.
- On the web, `Button` sets the DOM `disabled` attribute itself and reads its latest props when pressed. react-native-web updates Pressable's press handler in a passive effect, which dropped a retry click that landed right after the button re-enabled (`offlineNotice.test.tsx` caught it).
- Shared buttons render the label inside a `div` (React Native `Text`); Mantine used `span`s. Browsers and screen readers treat them the same.
- The shared modal's close button is named ("Close"); Mantine's header close button had no name. Tests that pick a "Close" button in a dialog with a second Close action take the last one.
