# Agent Guidelines

This file is the single source of agent instructions for every harness. `CLAUDE.md` only imports it. Put new guidance here, not in harness-specific files.

## Models

Never use fast mode at any time, including urgent or verification work: no `-fast` model slugs, no `fast: "true"`, no Claude Code `/fast`. Cursor's per-role model routing (pstack) lives in `.cursor/rules/pstack-models.mdc`.

## Avoid Asking
Never use shell find or grep for discovery; use built-in search tools. If there's already a way to find / modify code, use that instead of asking to use gated tools like sed, find, and grep. I want to make as few approvals as possible.

## File Editing

Use built-in file editing tools (read_file, write_file, str_replace) to read and modify code directly. Do not fall back to shell commands (cat, echo, heredocs, python -c, etc.) for file I/O — that requires unnecessary user approval and is more error-prone.

## Keeping context small

Agent runs on this repo are billed by tokens, and most waste comes from command output and whole-file reads.

- Search before you read. Files over ~1,000 lines (`deploy/systemd/pantry-update.sh`, `docs/design/api-contract.md` and the largest test files) cost 20k–50k tokens to read whole: find the spot, then read that slice.
- `.ignore` keeps lockfiles, recorded scanner traces and long-line firmware fixtures out of search. Open them by path, or search them on purpose with `rg --no-ignore-dot <pattern> <path>`.
- Wait for a PR's CI with `scripts/wait-for-checks.sh <pr>`, not `gh pr checks --watch`. For a failed job, read only the tail of its log: `gh run view <run-id> --log-failed | tail -n 150`.

## Testing

CI is the gate: work is done when the PR's checks pass. If you want one local run of everything your branch can break, `scripts/agent-checks.sh` runs the checks for just the areas you changed.

CI's Go job runs `./scripts/test-coverage.sh`, which fails below the coverage threshold. When you run it locally and coverage has risen, it raises the threshold in the script; commit that change with your code.

Prefer API tests using the apitest framework in `internal/server/`. These exercise behavior from the customer's perspective and often eliminate the need for lower-level unit tests. Write unit tests only when API tests are insufficient (e.g., testing internal algorithms, edge cases in pure functions).

Test reproducible errors (bad requests, validation failures) but skip internal error paths (database errors, network timeouts) that API callers can't trigger. Focus coverage on customer-facing behavior.

Handler tests use a declarative table-driven framework with HTTP exchanges. Use `afterRequest: exchanges()` to verify behavior through subsequent HTTP requests rather than direct database queries. Test the HTTP contract, not implementation details. Direct DB queries in `afterRequest` are only acceptable when the data being verified is not exposed through any API endpoint.

### Handler test framework

Handler tests use `handlerTestCase` and `runHandlerTests` (defined in `test_runner_test.go`). Do not introduce separate test case types.

The `setup` and `afterRequest` callbacks both receive a `testEnv` struct:

```go
type testEnv struct {
    T             *testing.T
    DB            *sql.DB
    ProductStore  *product.Catalog
    OpenFoodFacts *fakeOpenFoodFacts
    Res           *http.Response // populated only inside afterRequest callbacks
}
```

The `testEnv.DB` is the **same connection** the handler under test uses, so rows inserted in `setup` are immediately visible to the handler.

```go
handlerTestCase{
    name: "example",
    setup: func(env testEnv) {
        // seed state — env.DB, env.ProductStore, env.T all available
    },
    httpExchange: httpExchange{...},
    afterRequest: exchanges(
        httpExchange{...}, // verify state through HTTP, not DB queries
    ),
}
```

Use `exchanges()` for `afterRequest` whenever the effect is observable via the HTTP API. Direct DB queries are a last resort for internal state that no endpoint exposes (e.g. timestamp precision checks).

### Negative-path locks (guards and refusals)

- A test for a guard, refusal, or fail-closed path must use a fixture where the guarded action would otherwise succeed: a real target (an existing file or directory behind a symlink), a valid id, a configured provider. A fixture that fails for another reason (dangling link, unknown id, missing config) passes even when the guard is deleted.
- Assert the side effect did not happen (no write through the link, no cart `Add`, no deploy step), not only the status code or the message.
- Where the guard narrows scope, also post the input that names the allowed value (for example an identity map) and assert the full eligible set still happens.
- Sanity check: deleting the guard line should make the test fail. If it would not, the test is not a lock.

Brief examples: PR #580 (`useItemIds` identity map vs swap-only 422), PR #582 (dangling-symlink receipt fixtures vs a symlink to a real directory).

### Go-to-shell output contracts

- Any Go binary output that a shell script parses (for example `backup result` lines read by `deploy/systemd/pantry-backup.sh`) must be locked by a test that builds and runs the real binary and feeds its real stdout through the real shell parser functions, extracted read-only from the script. Hand-written fake output in the shell test is not enough on its own.
- The extractor must fail the test if a function is missing or renamed. The test may skip only when bash is unavailable, and it must run on the Linux CI job.
- Assert a field that only the intended path produces (for example `result_source=go` and parsed sha256/size matching the result JSON), not fields a fallback would also fill.
- Cover a success case and at least one failure case, plus line order when the parser takes the first match.

Brief example: `internal/backup/wrapper_parse_test.go` (PR #600).

## Database Setup in Tests

Use `app.RunMigrations(conn)` to initialize test databases—never duplicate the schema inline. The `newTestPantry` helper in `internal/inventory/inventory_test.go` is the canonical pattern for the inventory package. Other packages follow the same convention (see `newTestCatalog` in `internal/product/product_test.go`, `newTestQueue` in `internal/scan/scan_test.go`, `newTestConsumptionLog` in `internal/suggestion/suggestion_test.go`).

## Naming

Data-access types are named for *what* they store, not *how* they store it — never `Repo` or generic `Store`. Each feature package has exactly one data-access type, named after its domain concept:

| Package      | Type              | Constructor           |
|---------------|--------------------|------------------------|
| `product`     | `Catalog`          | `NewCatalog`           |
| `inventory`   | `Pantry`           | `NewPantry`            |
| `scan`        | `Queue`            | `NewQueue`             |
| `suggestion`  | `ConsumptionLog`   | `NewConsumptionLog`    |
| `shopping`    | `Store`            | `NewStore`             |

`shopping.Store` is acceptable because it's namespaced by the `shopping` package (there's no ambiguity about what it stores) and that package has only one data-access type. Outside its own package, or in a handler struct field, disambiguate by what it holds — e.g. a handler depending on the shopping store names the field `ShoppingList`, not `Store`. Local variables follow the same rule: `catalog`, `pantry`, `scanQueue`, `consumptionLog`, `shoppingList` — never `repo` or generic `store`.

## Code Style

Error messages should be user-friendly without function names. Avoid redundant comments that restate code—keep godoc and WHY comments, remove WHAT comments and numbered steps.

## UI work

The existing web app in `frontend/` is the product and design source of truth. It currently uses React, Vite, and Mantine; `frontend/src/main.tsx` wraps the app in `MantineProvider`. CJ clarified the migration direction on 2026-12-02: evolve this web app incrementally from Mantine to React Native-compatible components, then derive Android from the same migrated UI. Read [ADR-004](docs/design/adr-004-web-led-react-native-migration.md) and the [readiness plan](docs/design/android-readiness-plan.md) before any web/mobile migration work.

Do not replace web routes with the existing `mobile/` Expo screens, use that prototype's appearance as the target, or rebuild the product in a new mobile application. That attempt is rejected. ADR-003's `mobile/`-replaces-`frontend/` direction and the Q10 route swap are withdrawn. Existing prototype code is not authority to continue that work.

For ordinary work on unmigrated screens, keep Mantine and the established web theme/layout. For explicitly scoped migration work, replace rendering incrementally inside the working web app with React Native-compatible shared components, preserving its appearance, workflows, accessibility, and regression tests. Prove the migrated UI in the web app before consuming it from an Android shell. Do not bundle a redesign or a web build/router replacement into the component migration.

The shared components live in `ui/src/primitives` and `ui/src/theme` (React Native rendered on the web through react-native-web; ADR-002's amendment records why not Tamagui). Follow [shared-ui-migration.md](docs/design/shared-ui-migration.md) to migrate a component: what moves into component styles, what stays as a `data-ui` web hook, and the parity spec to run.

Also follow the `frontend-design` skill when the work is visual: new UI, or a reshape of an existing screen. The skill is the upstream Anthropic skill, unmodified, including `LICENSE.txt`:

- `.cursor/skills/frontend-design/SKILL.md`
- `.agents/skills/frontend-design/SKILL.md` (same files, installed with `npx skills add anthropics/skills --skill frontend-design`; `skills-lock.json` records the source)

Apply that skill through the existing web design and the conventions in this file. A migration is not permission to invent a new visual direction: preserve the web app's palette, type, layout, copy, and interaction details in the replacement components. Unmigrated screens stay on Mantine; migrated components follow ADR-004's parity gates.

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

## Frontend Node version

The frontend requires Node.js 24. `frontend/.nvmrc` pins `24`. Vitest crashes under Node 20 (jsdom/undici). `frontend/package.json` sets `"engines": { "node": ">=24" }` and `frontend/.npmrc` sets `engine-strict=true`, so `npm ci` on an older Node fails immediately.

## Cursor Cloud specific instructions

Go coverage is `./scripts/test-coverage.sh` (needs `bc` and the Go version in `go.mod`). Frontend checks from `frontend/` need Node 24 (`frontend/.nvmrc`; Vitest crashes under Node 20): `npm test` (`vitest --run`), `npm run lint`, and `npx tsc -b`. `npm ci` installs frontend dependencies. The Cloud Agent image is `.cursor/Dockerfile`, referenced by `.cursor/environment.json`.
