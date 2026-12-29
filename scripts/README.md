# Scripts

## CI and agent helpers

| Script | What it does |
| --- | --- |
| `ci_areas.py` | Maps changed files to the CI areas they can affect (go, frontend, e2e, deploy_tests, docker, watch_worker, firmware). CI's `changes` job uses it on pull requests; every other event runs every area. An area is skipped only when every changed file is on its exclusion list, and `ci_areas_test.py` locks the cross-tree reads (Go reads `deploy/` and `shared/contract.ts`, Vitest reads a scanner-core source file, and so on). Search the area's tests for reads of a path before you exclude it. |
| `agent-checks.sh` | Optional local run of the rust, go and frontend checks for the areas `ci_areas.py` picks from your diff against `origin/master`. `--list` prints the groups without running them. |
| `wait-for-checks.sh <pr>` | Waits for a PR's checks quietly, then prints one summary and a `--log-failed | tail` command per failure. It skips the advisory `Test metrics` workflow's checks. Use it instead of `gh pr checks --watch`. |
| `test-coverage.sh` | CI's Go job: `go test -race -shuffle=on` with `-coverpkg` across the module, failing below the fixed 85.0% `COVERAGE_THRESHOLD` floor, which only CJ changes. Prints only failing tests and the total. |
| `render-brand-icons.mjs` | Regenerates every brand PNG (`internal/brand/logo.png`, the web icons in `frontend/public/`, the Android launcher icons in `android-shell/assets/`) from `mark.svg` and `favicon.svg` with Chromium. Run `node scripts/render-brand-icons.mjs` after editing either SVG; it needs `@playwright/test` from `frontend/` (or `NODE_PATH` pointing at a Playwright install). |
| `check-stockbot-names.sh` | Fails on old product names outside the places that must stay `pantry`. |
| `publish-moving-tags.sh` | Release only: moves the image's branch tags when the commit is still the tip. |
| `release_notes_reminder.py` | Opens one issue while the newest `docs/release-notes/` week ended more than 9 days ago, and closes it once fresh notes are on master (`release-notes-reminder.yml`). `DRY_RUN=true` logs the action and writes nothing. |
| `install-ci-tool.sh flyctl\|tofu` | Installs flyctl or OpenTofu from its GitHub release, refusing any download that does not match the sha256 pinned in the script. Bump a tool by changing both lines. |
| `fly-deploy.sh <sha>` | `flyctl deploy --image ghcr.io/rhionin/pantry:<sha>` for the Release deploy job and the rollback workflow; rejects anything but a full lowercase hex sha and prints `Fly deploy finished for <sha>`. |
| `preflight-fly-cloudflare.sh` | The `Fly and Cloudflare preflight` workflow's checks: read-only Fly call, Cloudflare token status, the `rhionin.com` zone and its DNS records. Prints `preflight ok: fly, cloudflare-dns`; never prints a token. |
| `firmware_rust_esp_ci.sh` | The ESP32-S3 build's detect, pin-loading and verification steps. |

Contract checks run in CI's **Shell script linting** job:

- `validate_ci_platform_matrix.py`: `ci.yml` stays Linux-only on pull requests (macOS and Windows builds are opt-in through **Run workflow**), manual runs never publish, `docker-publish` needs every test job, and the `changes` job turns every area on outside pull requests.
- `check_workflow_path_filters.py`: path-filtered workflows include the fixture trees their tests read.

Each `*_test.sh` and `*_test.py` next to a script is its test.

## count-tests.py


Advisory test calorie density. It never fails a build and never blocks a merge.

```bash
python3 scripts/count_tests_test.py

scripts/collect-test-metrics.sh . /tmp/stockbot-metrics
python3 scripts/count-tests.py diff /tmp/base/metrics.json /tmp/head/metrics.json \
  --base-repo /tmp/base-tree --head-repo /tmp/head-tree
```

**Density** is non-blank, non-comment test lines divided by production lines a test actually ran. Lower means fewer test lines per line that ran. The headline is per language, plus an overall unit total that sums those lines. It is not the average of the two densities.

| | What counts |
| --- | --- |
| Test LOC | Go `*_test.go`. Web unit: `frontend/src/**/*.test.{ts,tsx}`, `frontend/src/test-setup.ts`, and `shared/**/*.test.ts`. |
| Covered prod LOC | Go: code lines inside a `-coverpkg` coverprofile block with count > 0. Web: code lines that start a statement with hits > 0 in Vitest v8 `coverage-final.json`. |
| E2E | `frontend/e2e/**/*.ts`, reported on its own and left out of unit density. |
| Excluded | `node_modules`, `vendor`, `dist`, `build`, `coverage`, `testdata/`, `fixtures/`, `__snapshots__/`, `*.snap`, `*.bak`, `*.d.ts`, and Go files whose header is `// Code generated … DO NOT EDIT.` |

A line with code and a trailing comment counts. A `//` inside a string on that same line does not start a comment. Block comments continue across lines. A raw string or template quote does not: the next physical line is scanned on its own. That is the v1.0 rule the 2026-10-17 master baseline was measured with (Go about 2.62, web unit about 3.15, overall about 2.74).

`diff` reports marginal density, which is the test lines added between two reports divided by the covered production lines added. It is undefined when covered lines did not increase.

| Flag | Meaning |
| --- | --- |
| A | Marginal density is above twice that baseline: Go > 5.2, web > 6.3. |
| B | Not computed. The hook is in `flag_b_todo()`: pair the delta with diff-scoped mutation scores (gremlins for Go, Stryker for web) before reading a shorter suite as weaker. |
| C | A new production line is covered, and the tests in its own package did not cover it. Go uses a second, package-local coverprofile (`go test` without `-coverpkg`). Web, unless a package-local coverage file is passed, counts only new covered lines in a directory that has no test file. |

`vi.fn(` is the web mock count (the call with the parenthesis). `rapid.Check(` and `fc.assert(`, `.prop(`, `fc.property(` are the property-test counts. Go sleeps are `time.Sleep(`. Assertions per 100 test lines use `t.Error` / `t.Fatal` (and the f variants), `assert.` / `require.`, and web `expect(`.

`.github/workflows/test-metrics.yml` runs this on pull requests that change more than docs (one sticky comment), on every master push, weekly, and on `workflow_dispatch`. On a pull request the head tree is the merge commit and the base tree is that commit's first parent, so other commits that landed on the base branch are not part of the delta. Each master push saves its report as the base for later pull requests, keyed by commit and by a hash of `count-tests.py` and `collect-test-metrics.sh`; a pull request that changes either script measures its base again. A failure there does not fail the build. The metrics job itself fails when Vitest does not write `coverage-final.json`, so a missing web density is not a green job with a warning.
