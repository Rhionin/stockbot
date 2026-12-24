# Agent Guidelines

This file holds the agent instructions every task needs, for every harness; `CLAUDE.md` only imports it. Guidance for one part of the repo lives in that folder's `AGENTS.md`, which loads when you work there (Claude Code reads it through the folder's `CLAUDE.md` import):

- `internal/AGENTS.md`: Go handler tests, test databases, data-access naming.
- `frontend/AGENTS.md`: UI work and the React Native migration, running the app for Playwright, Node 26. `ui/` points there too.

Put new guidance in the narrowest of these files that covers it, not in harness-specific files.

After resolving merge conflicts, diff each conflicted file against master and list in the PR body every master line you dropped, with the reason.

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

CI runs the Go tests with `-race -shuffle=on` and Vitest with shuffled files and tests. A data race or an order-dependent test fails the pull request that adds it. A failing Go package prints `-test.shuffle <seed>` and the Vitest step prints its seed: replay with `go test -race -shuffle=<seed> ./internal/<pkg>` or `npx vitest --run --sequence.shuffle.files --sequence.shuffle.tests --sequence.seed=<seed>`, and fix the cause rather than the test's order.

CI skips the jobs a pull request cannot affect, using `scripts/ci_areas.py`; pushes to master run everything. If you add a test that reads a file from another top-level folder (a Go test reading `shared/` or `deploy/`, a Vitest test reading `firmware/`), make sure `ci_areas.py` still runs that test's area when the file changes, and add a case to `scripts/ci_areas_test.py`.

CI's Go job runs `./scripts/test-coverage.sh` (needs the Go version in `go.mod`), which fails below the coverage floor. The floor is fixed at 85.0% and only CJ changes it; deleting weak or change-detector tests is fine while coverage stays at or above the floor.

Test reproducible errors (bad requests, validation failures) but skip internal error paths (database errors, network timeouts) that callers can't trigger. Focus coverage on customer-facing behavior.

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

## Guardrails

`go test ./internal/archcheck` runs with `go test ./...` and fails on backsliding. Baselines live in `internal/archcheck/baseline.json` and only shrink.

- gofmt: every non-generated `.go` file must be formatted. Fix: `gofmt -w <file>`.
- Function length: no non-test function body over 100 lines. Fix: split it into named steps.
- Layering: nothing outside `internal/server` and `cmd/` imports `internal/server`; `shopping`, `inventory`, `scan`, `auth`, `group` and `supply` do not import `net/http`. Fix: move HTTP code into `internal/server`.
- Test hooks: exported `*ForTest` identifiers belong in `export_test.go`, not production files.
- Fixed waits in tests: `scripts/check_go_test_sleeps.py` (separate check) rejects `time.Sleep(` and a bare `<-time.After(` in `*_test.go`, and `time.sleep(` in `scripts/*_test.py`, unless the line or the line above has `//sleep-ok: <reason>` (Python: `# sleep-ok: <reason>`). Use it only where the wait is the behaviour under test; otherwise wait on a channel, fake clock or poll helper.
- Never add to a baseline. Fix the code, or ask CJ. Remove a baseline entry once you fix it.

## Foreman loop

Labels hand work between builder, reviewer and fixer agents in GitHub Actions, and an hourly janitor re-dispatches stalled hand-offs. Read `docs/agents/foreman-loop.md` before labelling issues or PRs `foreman:*`.

## Code Style

Error messages should be user-friendly without function names. Avoid redundant comments that restate code—keep godoc and WHY comments, remove WHAT comments and numbered steps.
