#!/usr/bin/env bash
# Run the local checks for the parts of the repo a change touches.
#
# An optional local run; CI is the gate. Which groups run comes from
# scripts/ci_areas.py, the same mapping CI uses to skip jobs, so a
# firmware-only change doesn't pay for a 4-minute Go coverage run. Every group
# runs even after one fails, and a short summary prints at the end.
#
# Usage: scripts/agent-checks.sh [--list] [base-ref]
#   base-ref  compare against this ref (default origin/master); uncommitted and
#             untracked files count as changed
#   --list    print the check groups that would run, then exit
#
# Test hook: STOCKBOT_CHANGED_FILES (newline-separated) replaces the git diff.

set -euo pipefail

# The repo is found through git, not this file's location, so a copy on PATH
# (the Claude workflows install one) checks whatever branch is checked out.
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

list_only=false
if [ "${1:-}" = "--list" ]; then
    list_only=true
    shift
fi
base="${1:-origin/master}"

changed_files() {
    if [ -n "${STOCKBOT_CHANGED_FILES+x}" ]; then
        printf '%s\n' "$STOCKBOT_CHANGED_FILES"
        return
    fi
    local merge_base
    if ! merge_base=$(git merge-base "$base" HEAD 2>/dev/null); then
        echo "Can't find a common ancestor with ${base}. Fetch it first (git fetch origin master) or pass another base ref." >&2
        exit 2
    fi
    {
        git diff --name-only --no-renames "$merge_base"
        git ls-files --others --exclude-standard
    } | sort -u
}

if [ ! -f scripts/ci_areas.py ]; then
    echo "This branch predates scripts/ci_areas.py; rebase it on master." >&2
    exit 2
fi
areas=$(changed_files | python3 scripts/ci_areas.py --list)
has_area() { grep -qx "$1" <<<"$areas"; }

groups=()
has_area firmware && groups+=(rust)
has_area go && groups+=(go)
has_area frontend && groups+=(frontend)

if $list_only; then
    if [ ${#groups[@]} -gt 0 ]; then
        printf '%s\n' "${groups[@]}"
    fi
    exit 0
fi

ci_extra=$(grep -vxE 'firmware|go|frontend' <<<"$areas" | paste -sd' ' - || true)
if [ -n "$ci_extra" ]; then
    echo "CI also runs: ${ci_extra} (no local check)."
fi
if [ ${#groups[@]} -eq 0 ]; then
    echo "Nothing to check locally."
    exit 0
fi

# Each check is an && chain: `if ! check_x` turns off set -e inside it, so a
# failing step would otherwise be hidden by a later passing one.
check_rust() {
    (
        cd firmware/rust &&
            cargo fmt --all -- --check &&
            cargo clippy --quiet --all-targets -- -D warnings &&
            cargo test --locked --quiet
    )
}

check_go() {
    ./scripts/test-coverage.sh
}

check_frontend() {
    (
        cd frontend &&
            { [ -d node_modules ] || npm ci --no-audit --no-fund --loglevel=error; } &&
            npm run --silent typecheck &&
            npm run --silent lint &&
            npx vitest --run --reporter=dot
    )
}

failed=()
for g in "${groups[@]}"; do
    echo "== ${g}"
    if ! "check_${g}"; then
        failed+=("$g")
    fi
done

echo ""
if [ ${#failed[@]} -gt 0 ]; then
    echo "FAILED: ${failed[*]} (ran: ${groups[*]})"
    exit 1
fi
echo "OK: ${groups[*]}"
