#!/usr/bin/env bash
# Tests for scripts/agent-checks.sh: path-to-check mapping, the git diff it
# reads, and that one failing group neither hides nor skips the others.
#
# Run: bash scripts/agent-checks_test.sh

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SOURCE="${ROOT}/scripts/agent-checks.sh"

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

expect_groups() {
    local name="$1" files="$2" want="$3" got
    got=$(STOCKBOT_CHANGED_FILES="$files" bash "$SOURCE" --list | paste -sd' ' -)
    [ "$got" = "$want" ] || fail "${name}: want groups '${want}', got '${got}'"
}

expect_groups firmware-only $'firmware/rust/crates/x/src/lib.rs' "rust"
expect_groups go-only $'internal/scan/commit.go\ngo.sum' "go"
expect_groups frontend-only $'frontend/src/App.tsx' "frontend"
# Go contract tests read shared/contract.ts and deploy/.
expect_groups shared-feeds-go $'frontend/src/App.tsx\nshared/contract.ts' "go frontend"
expect_groups deploy-feeds-go $'deploy/setup.sh' "go"
expect_groups testdata-feeds-all $'testdata/scenarios/a.trace.json' "rust go frontend"
expect_groups coverage-script $'scripts/test-coverage.sh' "go"
expect_groups docs-and-agent-config $'docs/api/errors.md\nAGENTS.md' ""
expect_groups workflow-change-runs-all $'.github/workflows/ci.yml' "rust go frontend"
expect_groups mixed $'AGENTS.md\ncmd/server/main.go\nfirmware/rust/Cargo.toml' "rust go"

# Nothing locally checkable -> exit 0 without running anything.
out=$(STOCKBOT_CHANGED_FILES=$'docs/x.md' bash "$SOURCE")
grep -q 'Nothing to check locally' <<<"$out" || fail "ci-only run: missing 'Nothing to check locally'"

# Real git diff: committed, uncommitted and untracked changes all count, and
# files already on the base branch don't.
repo="$tmp/repo"
mkdir -p "$repo/scripts" "$repo/internal" "$repo/frontend" "$repo/firmware/rust" "$repo/.github/workflows"
cp "$SOURCE" "$ROOT/scripts/ci_areas.py" "$ROOT/scripts/check_workflow_path_filters.py" "$repo/scripts/"
cp "$ROOT/.github/workflows/firmware-rust.yml" "$repo/.github/workflows/"
(
    cd "$repo"
    git init -q -b master
    git config user.email test@example.com
    git config user.name test
    echo a >internal/a.go
    echo a >frontend/a.ts
    echo a >firmware/rust/a.rs
    git add -A
    git commit -qm base
    git checkout -qb work
    echo b >>internal/a.go
    git commit -qam go-change
    echo b >>frontend/a.ts
)
got=$(cd "$repo" && bash scripts/agent-checks.sh --list master | paste -sd' ' -)
[ "$got" = "go frontend" ] || fail "git diff: want 'go frontend', got '${got}'"
echo b >"$repo/firmware/rust/new.rs"
got=$(cd "$repo" && bash scripts/agent-checks.sh --list master | paste -sd' ' -)
[ "$got" = "rust go frontend" ] || fail "untracked file: want 'rust go frontend', got '${got}'"

set +e
out=$(cd "$repo" && bash scripts/agent-checks.sh --list no-such-ref 2>&1)
code=$?
set -e
[ "$code" -eq 2 ] || fail "unknown base ref: exit ${code}, want 2"
grep -q "Can't find a common ancestor" <<<"$out" || fail "unknown base ref: missing message"

# A failing group (rust) still lets the next group (frontend) run, and the
# summary names the failure with a non-zero exit.
bin="$tmp/bin"
mkdir -p "$bin" "$repo/frontend/node_modules"
cat >"$bin/cargo" <<'EOF'
#!/usr/bin/env bash
echo "cargo $*" >>"$STUB_LOG"
[ "$1" = "fmt" ] && exit 1
exit 0
EOF
cat >"$bin/npm" <<'EOF'
#!/usr/bin/env bash
echo "npm $*" >>"$STUB_LOG"
[ -n "${STUB_NPM_FAIL:-}" ] && [[ "$*" == *"$STUB_NPM_FAIL"* ]] && exit 1
exit 0
EOF
cat >"$bin/npx" <<'EOF'
#!/usr/bin/env bash
echo "npx $*" >>"$STUB_LOG"
EOF
chmod +x "$bin"/*
log="$tmp/stub.log"
: >"$log"
set +e
out=$(cd "$repo" && PATH="$bin:$PATH" STUB_LOG="$log" \
    STOCKBOT_CHANGED_FILES=$'firmware/rust/a.rs\nfrontend/a.ts' bash scripts/agent-checks.sh 2>&1)
code=$?
set -e
[ "$code" -eq 1 ] || fail "failing group: exit ${code}, want 1 (output: ${out})"
grep -q '^FAILED: rust (ran: rust frontend)$' <<<"$out" || fail "failing group: summary missing (output: ${out})"
grep -q '^npx vitest --run --reporter=dot$' "$log" || fail "failing group: frontend tests did not run after rust failed"
grep -q '^npm ci' "$log" && fail "frontend: ran npm ci although node_modules exists"

: >"$log"
out=$(cd "$repo" && PATH="$bin:$PATH" STUB_LOG="$log" \
    STOCKBOT_CHANGED_FILES=$'frontend/a.ts' bash scripts/agent-checks.sh 2>&1)
grep -q '^OK: frontend$' <<<"$out" || fail "passing run: missing OK summary (output: ${out})"
grep -q cargo "$log" && fail "frontend-only change ran cargo"

# A failing first frontend step fails the group even though later steps pass.
: >"$log"
set +e
out=$(cd "$repo" && PATH="$bin:$PATH" STUB_LOG="$log" STUB_NPM_FAIL=typecheck \
    STOCKBOT_CHANGED_FILES=$'frontend/a.ts' bash scripts/agent-checks.sh 2>&1)
code=$?
set -e
[ "$code" -eq 1 ] || fail "frontend typecheck failure: exit ${code}, want 1 (output: ${out})"
grep -q '^FAILED: frontend' <<<"$out" || fail "frontend typecheck failure: summary missing (output: ${out})"

echo "agent-checks_test ok"
