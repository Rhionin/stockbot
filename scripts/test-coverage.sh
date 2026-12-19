#!/bin/bash
set -euo pipefail

# Minimum required line coverage percentage.
# 85.1 is the clean ./... total after stage-1 sign-in. :8080 stays open
# until the household password is retired, and the added handler tests
# cover the cart, scan, and sync branches that the fresh database reaches.
# A cached go test run can report a different total. Do not ratchet from that
# result when the number looks like a cache artifact.
COVERAGE_THRESHOLD=85.1

cover_profile_path() {
    echo "${STOCKBOT_COVERAGE_PROFILE:-coverage.out}"
}

fail_coverage_parse() {
    local msg="$1"
    echo "ERROR: ${msg}" >&2
    exit 1
}

parse_coverage_from_cover_func() {
    local cover_tmp="$1"
    local cover_status="$2"

    if [ "$cover_status" -ne 0 ]; then
        if [ -s "$cover_tmp" ]; then
            cat "$cover_tmp" >&2
        fi
        fail_coverage_parse "go tool cover -func failed (exit ${cover_status})"
    fi

    local total_line
    total_line=$(grep '^total:' "$cover_tmp" | tail -1 || true)
    if [ -z "$total_line" ]; then
        if [ -s "$cover_tmp" ]; then
            cat "$cover_tmp" >&2
        fi
        fail_coverage_parse "go tool cover -func output has no total: line"
    fi

    local pct
    pct=$(echo "$total_line" | awk '{print $3}' | sed 's/%//')
    if ! [[ $pct =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
        fail_coverage_parse "could not parse total coverage from: ${total_line}"
    fi
    echo "$pct"
}

# CI test hooks (documented in scripts/test-coverage_test.sh): STOCKBOT_COVERAGE_SKIP_GO_TEST, STOCKBOT_GO_TEST_CMD,
# STOCKBOT_COVER_FUNC_OUTPUT, STOCKBOT_COVER_FUNC_CMD, STOCKBOT_COVERAGE_SELF, STOCKBOT_COVERAGE_PROFILE.
#
# CI splits the Go tests across runners (the go-shard jobs in ci.yml):
#   STOCKBOT_GO_SHARD=2/3        test only that shard's packages (scripts/go_shards.py), still
#                                measuring coverage of every package; write the profile, skip the threshold
#   STOCKBOT_COVERAGE_PARTS=dir  merge every *.out profile under dir into the profile, then check
#                                the threshold as usual (go tool cover adds up repeated blocks)
merge_coverage_parts() {
    local dir="$1"
    local out="$2"
    local parts=()
    mapfile -t parts < <(find "$dir" -type f -name '*.out' | sort)
    if [ "${#parts[@]}" -eq 0 ]; then
        fail_coverage_parse "no coverage profiles under ${dir}"
    fi
    {
        head -n 1 "${parts[0]}"
        tail -q -n +2 "${parts[@]}"
    } >"$out"
}
run_cover_func_to_file() {
    local profile="$1"
    local out="$2"

    if [ -n "${STOCKBOT_COVER_FUNC_OUTPUT+x}" ]; then
        printf '%s\n' "$STOCKBOT_COVER_FUNC_OUTPUT" >"$out"
        return 0
    fi

    if [ -n "${STOCKBOT_COVER_FUNC_CMD:-}" ]; then
        bash -c "$STOCKBOT_COVER_FUNC_CMD" >"$out" 2>&1
        return $?
    fi

    go tool cover -func="$profile" >"$out" 2>&1
}

# CI's Go jobs only build and vet, so formatting is enforced here.
check_gofmt() {
    local unformatted
    unformatted=$(gofmt -l "$@") || return 1
    if [ -n "$unformatted" ]; then
        echo "ERROR: run gofmt -w on these files:" >&2
        echo "$unformatted" >&2
        return 1
    fi
}

# Show only what needs attention: failing tests and packages. Passing-package
# lines (each lists every -coverpkg package, ~2 KB), per-package coverage and
# module downloads are dropped; the threshold check below prints the total.
only_failures() {
    grep -vE '^(ok|\?) |^coverage: |^go: downloading ' || true
}

if [ -n "${STOCKBOT_GO_TEST_CMD:-}" ]; then
    bash -c "$STOCKBOT_GO_TEST_CMD" 2>&1 | only_failures
elif [ -z "${STOCKBOT_COVERAGE_SKIP_GO_TEST:-}" ]; then
    # Third-party Go under frontend/node_modules (flatted ships a Go port) is not
    # stockbot code. Leaving it in ./... drops the baseline whenever node_modules exists.
    mapfile -t PKGS < <(go list ./... | grep -v '/node_modules/')
    TEST_PKGS=("${PKGS[@]}")
    if [ -n "${STOCKBOT_GO_SHARD:-}" ]; then
        SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
        mapfile -t TEST_PKGS < <(printf '%s\n' "${PKGS[@]}" | python3 "${SCRIPT_DIR}/go_shards.py" --shard "$STOCKBOT_GO_SHARD")
        echo "Shard ${STOCKBOT_GO_SHARD}: ${#TEST_PKGS[@]} of ${#PKGS[@]} packages"
    fi
    mapfile -t PKG_DIRS < <(go list -f '{{.Dir}}' "${TEST_PKGS[@]}")
    check_gofmt "${PKG_DIRS[@]}" || exit 1
    COVERPKG=$(IFS=,; echo "${PKGS[*]}")
    # -race and -shuffle=on catch data races and order-dependent tests on the
    # pull request that adds them. A failing package prints "-test.shuffle <seed>";
    # replay with go test -race -shuffle=<seed> <package>.
    go test -race -shuffle=on -cover -coverpkg="${COVERPKG}" -coverprofile="$(cover_profile_path)" "${TEST_PKGS[@]}" 2>&1 | only_failures
fi

if [ -n "${STOCKBOT_GO_SHARD:-}" ]; then
    echo "Shard ${STOCKBOT_GO_SHARD} passed; coverage is checked once every shard's profile is merged."
    exit 0
fi

if [ -n "${STOCKBOT_COVERAGE_PARTS:-}" ]; then
    merge_coverage_parts "$STOCKBOT_COVERAGE_PARTS" "$(cover_profile_path)"
fi

profile=$(cover_profile_path)
cover_tmp=$(mktemp)
trap 'rm -f "$cover_tmp"' EXIT

set +e
run_cover_func_to_file "$profile" "$cover_tmp"
cover_status=$?
set -e

COVERAGE=$(parse_coverage_from_cover_func "$cover_tmp" "$cover_status")

if awk "BEGIN {exit !($COVERAGE < $COVERAGE_THRESHOLD)}"; then
    echo "FAIL: coverage ${COVERAGE}% is below threshold ${COVERAGE_THRESHOLD}%"
    exit 1
else
    echo "PASS: coverage ${COVERAGE}% (threshold ${COVERAGE_THRESHOLD}%)"

    # If the codified threshold has fallen more than 0.5% behind actual
    # coverage, ratchet it up. Small fluctuations (within 0.5%) are left alone
    # so coverage can wobble during development without tripping the ratchet.
    if awk "BEGIN {exit !(($COVERAGE - $COVERAGE_THRESHOLD) > 0.5)}"; then
        SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
        SCRIPT_PATH="${STOCKBOT_COVERAGE_SELF:-${SCRIPT_DIR}/test-coverage.sh}"

        sed -i.bak "s/^COVERAGE_THRESHOLD=.*/COVERAGE_THRESHOLD=${COVERAGE}/" "$SCRIPT_PATH"
        rm -f "${SCRIPT_PATH}.bak"

        echo "Threshold updated to ${COVERAGE}% in ${SCRIPT_PATH}; commit that change."
    fi
fi

rm -f "$(cover_profile_path)"