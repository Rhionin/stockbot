#!/bin/bash
set -euo pipefail

# Minimum required line coverage percentage. The floor is fixed: only the repo
# owner changes it, so deleting a weak test never fails CI while coverage stays
# at or above it.
COVERAGE_THRESHOLD=85.0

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
# STOCKBOT_COVER_FUNC_OUTPUT, STOCKBOT_COVER_FUNC_CMD, STOCKBOT_COVERAGE_PROFILE.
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
    PIECES=()
    if [ -n "${STOCKBOT_GO_SHARD:-}" ]; then
        SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
        TEST_PKGS=()
        while IFS=$'\t' read -r pkg flag regex; do
            if [ -z "$flag" ]; then
                TEST_PKGS+=("$pkg")
            else
                PIECES+=("${pkg}"$'\t'"${flag}"$'\t'"${regex}")
            fi
        done < <(printf '%s\n' "${PKGS[@]}" | python3 "${SCRIPT_DIR}/go_shards.py" --shard "$STOCKBOT_GO_SHARD")
        echo "Shard ${STOCKBOT_GO_SHARD}: ${#TEST_PKGS[@]} packages and ${#PIECES[@]} split pieces of ${#PKGS[@]} packages"
    fi
    SHARD_DIRS=("${TEST_PKGS[@]}")
    for piece in "${PIECES[@]}"; do
        SHARD_DIRS+=("${piece%%$'\t'*}")
    done
    mapfile -t PKG_DIRS < <(go list -f '{{.Dir}}' "${SHARD_DIRS[@]}")
    check_gofmt "${PKG_DIRS[@]}" || exit 1
    COVERPKG=$(IFS=,; echo "${PKGS[*]}")
    PROFILE=$(cover_profile_path)
    # -race and -shuffle=on catch data races and order-dependent tests on the
    # pull request that adds them. A failing package prints "-test.shuffle <seed>";
    # replay with go test -race -shuffle=<seed> <package>.
    if [ "${#TEST_PKGS[@]}" -gt 0 ] || [ "${#PIECES[@]}" -eq 0 ]; then
        go test -race -shuffle=on -cover -coverpkg="${COVERPKG}" -coverprofile="$PROFILE" "${TEST_PKGS[@]}" 2>&1 | only_failures
    fi
    # A split package's pieces each get their own go test call and profile, merged
    # into the one profile this shard uploads (repeated blocks add up).
    piece_profiles=()
    n=0
    for piece in "${PIECES[@]}"; do
        n=$((n + 1))
        IFS=$'\t' read -r pkg flag regex <<<"$piece"
        piece_profile="${PROFILE}.piece${n}"
        go test -race -shuffle=on -cover -coverpkg="${COVERPKG}" -coverprofile="$piece_profile" "$flag" "$regex" "$pkg" 2>&1 | only_failures
        piece_profiles+=("$piece_profile")
    done
    if [ "${#piece_profiles[@]}" -gt 0 ]; then
        merged=$(mktemp)
        {
            if [ "${#TEST_PKGS[@]}" -gt 0 ]; then cat "$PROFILE"; else head -n 1 "${piece_profiles[0]}"; fi
            tail -q -n +2 "${piece_profiles[@]}"
        } >"$merged"
        mv "$merged" "$PROFILE"
        rm -f "${piece_profiles[@]}"
    fi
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
    echo "FAIL: coverage ${COVERAGE}% is below the floor ${COVERAGE_THRESHOLD}%"
    exit 1
fi
echo "PASS: coverage ${COVERAGE}% (floor ${COVERAGE_THRESHOLD}%)"

rm -f "$(cover_profile_path)"