# Frontend guidelines (`frontend/`, `ui/`, `shared/` UI code)

Read with the root `AGENTS.md`.

## UI work

The existing web app in `frontend/` is the product and design source of truth. It uses React, Vite, and the shared React Native primitives in `ui/`. Mantine is gone: `frontend/src/main.tsx` loads the theme stylesheet (`ui/src/theme/theme.css`, `--stock-*` variables, edited by hand with its native twin `nativeTheme.ts` and locked by `src/sharedUi/themeContract.test.ts`) and mounts the shared `ToastHost`. CJ's direction (2026-12-02) was to evolve this web app incrementally from Mantine to React Native-compatible components, then derive Android from the same UI. The Mantine migration is complete (removed 2026-12-05); Android is the remaining step. Read [ADR-004](../docs/design/adr-004-web-led-react-native-migration.md) and the [readiness plan](../docs/design/android-readiness-plan.md) before any web/mobile migration work.

The separate Expo prototype that lived in `mobile/` was rejected and removed on 2026-12-03. Do not recreate it, replace web routes with an Expo app, use that prototype's appearance as the target, or rebuild the product in a new mobile application. ADR-003's mobile-replaces-`frontend/` direction and the Q10 route swap are withdrawn (the ADR is in `docs/archive/`).

Build new UI from the shared primitives and keep the established web theme/layout; do not add Mantine (lint bans `@mantine/*` imports). Preserve appearance, workflows, accessibility, and regression tests when changing a component. Prove UI in the web app before consuming it from an Android shell. Do not bundle a redesign or a web build/router replacement into a component change.

The shared components live in `ui/src/primitives` and `ui/src/theme` (React Native rendered on the web through react-native-web; [ADR-005](../docs/design/adr-005-react-native-primitives-shared-ui.md) records the decision; on 2026-12-12 CJ ruled out Tamagui and Unistyles after on-device spikes, so don't add a styling library). Follow [shared-ui-migration.md](../docs/design/shared-ui-migration.md) (the migration is finished; it is now the guide to the primitives) for what moves into component styles and what stays as a `data-ui` web hook.

Also follow the `frontend-design` skill when the work is visual: new UI, or a reshape of an existing screen. The skill is the upstream Anthropic skill, unmodified, including `LICENSE.txt`:

- `.agents/skills/frontend-design/SKILL.md` (installed with `npx skills add anthropics/skills --skill frontend-design`; `skills-lock.json` records the source)
- `.cursor/skills/frontend-design` is a symlink to it, so edit or reinstall only the `.agents/` copy.

Apply that skill through the existing web design and the conventions in this file. A migration is not permission to invent a new visual direction: preserve the web app's palette, type, layout, copy, and interaction details in the replacement components. 

## Running the app for Playwright MCP

Local development is two processes. From the repository root, start the API:

```bash
go run ./cmd/server
```

It listens on `ADDR` (default `:8080`). In another terminal, from `frontend/`:

```bash
npm run dev
```

Vite serves the live UI, usually at `http://127.0.0.1:5173`, and proxies `/api` and `/brand` to the Go server (`frontend/vite.config.ts`, override with `VITE_API_PROXY_TARGET`). Open that Vite URL for layout checks. During development the Go address serves the placeholder assets document; the live UI is the Vite origin.

Playwright MCP is the `playwright` server in `.cursor/mcp.json`. The server command is `npx @playwright/mcp@latest`, matching the [Playwright MCP getting-started guide](https://playwright.dev/docs/next/getting-started-mcp). After both processes are up, point that browser at the Vite origin (the URL Vite printed, typically `http://127.0.0.1:5173`) and use its snapshot and screenshot tools to check layout. That origin proxies API calls, so the page is the running app. On a machine with no display, add `--headless` to the server args in `.cursor/mcp.json`.

## React lint (hooks and `dangerouslySetInnerHTML`)

`npm run lint` runs ESLint with `--max-warnings 0` over `frontend/`, `shared/`, and `ui/`. The shared policy in `eslint.typed.js` wires `eslint-plugin-react-hooks` (including `react-hooks/rules-of-hooks` and `react-hooks/exhaustive-deps` as **error**) into all three trees, and bans `dangerouslySetInnerHTML` through `no-restricted-syntax`. Every `react-hooks/*` rule of the installed plugin that reports real mistakes is **error**, including the React Compiler rules: `static-components` (components defined inside components), `set-state-in-render`, `purity`, `refs`, `immutability`, `globals`, `set-state-in-effect`, `no-deriving-state-in-effects`, `use-memo`, `void-use-memo`, `preserve-manual-memoization`, `incompatible-library`, `error-boundaries`, `unsupported-syntax`, `component-hook-factories`, `capitalized-calls`, `config`, `gating`, `memoized-effect-dependencies`, `exhaustive-effect-dependencies`, `rule-suppression` and `fbt`. Left out on purpose: `hooks` (flags a property such as `copy.useX` as a hook), `memo-dependencies` (overlaps `exhaustive-deps`), and the compiler bail-out reports `todo`, `invariant`, `syntax`. `src/reactLint.test.ts` fails when a plugin upgrade adds a rule that is neither enforced nor on its omitted list. Fix violations in code; do not downgrade rules to `warn` or turn them off.

List keys are checked by `no-restricted-syntax` selectors in `eslint.typed.js` (locked by `src/listKeyLint.test.ts`). The build rejects a list item with no `key` of its own (a key on a nested child does not count) in a `.map`/`.flatMap`/`Array.from` callback written as an arrow or `function`, returned directly, from a ternary or `&&`, or in a `return`; a `<>...</>` fragment as a list item; JSX passed to `.push(...)`; and a key built from `i`, `j`, `idx` or `index`. Repeated keys are caught only when a test renders them (`src/test-setup.ts` fails the test).

An `eslint-disable` (line or block) is allowed only with a one-line reason on the same line or on the line above: what invariant you are preserving and why the rule does not apply. Unused disables fail lint (`reportUnusedDisableDirectives: error`). `src/reactLint.test.ts` locks rule severity and fixture behavior; dropping or weakening a rule should fail that test.

## TypeScript strictness

`npm run typecheck` and `npm run lint` are both CI gates. They cover `frontend/src`, `frontend/e2e`, `shared/` and `ui/` (also `deploy/watch-worker`, which has its own `npm run typecheck`).

- **Compiler.** Every `tsconfig` sets `strict`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride` and `noImplicitReturns` explicitly. `exactOptionalPropertyTypes` is off on purpose: it fires about 170 times on React props (`prop={maybeUndefined}`), including React Native's. `tsconfig.e2e.json` also leaves out the two index flags until its roughly 65 remaining sites are converted.
- **Indexing.** `items[i]` is `T | undefined`. Destructure (`const [first, ...rest] = items`) or narrow it. Where a loop bound guarantees the slot, use `nth(items, i)` (`shared/indexed.ts`, throws on a miss) rather than `!`. Use `lookup(record, key)` for the same on a record, and `record['key']` for a known key on an index signature.
- **`any`.** `typescript-eslint` `strictTypeChecked` (`frontend/eslint.typed.js`, shared by `frontend/`, `shared/` and `ui/` through their own `eslint.config.cjs`) bans explicit `any`, every `no-unsafe-*` use, `@ts-ignore` and `!` outside tests. The DOM and Vite type some inputs as `any`: read `MessageEvent.data` through `eventText()` (`src/api/eventPayload.ts`) and declare new `import.meta.env.VITE_*` variables in `src/vite-env.d.ts`. Use `unknown` plus narrowing for parsed JSON, not a cast to `any`.
- **Baseline.** `eslint-suppressions.json` records the pre-existing violations of the stricter rules (mostly `no-unnecessary-condition`). A new violation fails lint. A fixed one also fails until you run `npm run lint:prune`, so the file only shrinks. Never add to it by hand or run `--suppress-all` for new code: fix the code.
- **Tests.** Non-null assertions are allowed in `*.test.*` and `e2e/` (Testing Library and Playwright idiom). Nothing else is relaxed.

## Guardrails

Each check below fails CI when new code backslides. Every baseline only shrinks: fix the code and delete the entry (`npm run lint:prune` for ESLint). Never add to one.

- **CSS hooks that style nothing** (`src/sharedUi/cssHooks.test.ts`). A component sets `webHook="x"`, which renders `data-ui="x"`; a stylesheet that targets only `.x` styles nothing. It also reports `[data-ui~='x']` selectors no source mentions. Fix: select `[data-ui~='x']` in the CSS. Baseline: `src/sharedUi/cssHooks.baseline.json`.
- **Touch targets in axe scans** (`axeScan(page)` in `e2e/helpers.ts`). It enables axe's WCAG 2.2 `target-size` rule. Start every full-page axe scan from it, not `new AxeBuilder`. Fix: enlarge the target. Exclude a selector only with a comment naming a follow-up issue.
- **Function size and complexity** (`eslint.typed.js`). `max-lines-per-function` at 150 code lines and `complexity` at 20, for non-test code. Fix: split the function. Existing offenders sit in `eslint-suppressions.json`.
- **e2e locators and waits** (`eslint.typed.js`, `e2e/`). `page.locator('.x')` and `page.locator('#x')` are banned: use `getByRole`, `getByLabel` or a `[data-ui~='x']` locator. `page.waitForTimeout` is banned: wait for a visible state with `expect(locator)` or `expect.poll`. Calling `setTimeout` (or `window.setTimeout`) is banned in `e2e/` and in every `*.test.*` file: hold a request with `holdRoute(page, pattern, { method })` from `e2e/helpers.ts` and call `release()` after asserting the pending state, wait for animations with `document.getAnimations()`, use `waitFor`/`findBy*` in Vitest, or fake timers with `vi.advanceTimersByTimeAsync`. `test.setTimeout` is fine. A genuine exception needs an `eslint-disable-next-line` with a reason. `.mjs` scripts in `e2e/` are not linted.
- Lock tests: `src/guardrailLint.test.ts` (ESLint bans and caps) and the fixture cases in `cssHooks.test.ts`.

## Frontend Node version

The frontend requires Node.js 26. `frontend/.nvmrc` pins `26`. Vitest crashes under Node 20 (jsdom/undici). `frontend/package.json` sets `"engines": { "node": ">=26" }` and `frontend/.npmrc` sets `engine-strict=true`, so `npm ci` on an older Node fails immediately.

Checks from `frontend/`: `npm ci` installs dependencies, then `npm test` (`vitest --run`), `npm run lint` and `npm run typecheck`.

Vitest tests must not depend on the order they run in. `vi.stubGlobal` and `vi.stubEnv` are undone after each test, and `test-setup.ts` clears the shared toast store, but other state you set on `window` or `navigator` stays until you restore it. After adding a test that touches shared state, run `npx vitest --run --sequence.shuffle.files --sequence.shuffle.tests` a few times. The Cursor Cloud Agent image is `.cursor/Dockerfile`, referenced by `.cursor/environment.json`.
