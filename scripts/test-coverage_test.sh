#!/usr/bin/env bash
# Regression tests for scripts/test-coverage.sh cover parsing and the fixed coverage floor.
#
# CI-only hooks read by scripts/test-coverage.sh (never set in production):
#   STOCKBOT_COVERAGE_SKIP_GO_TEST — skip go test; inject cover output instead
#   STOCKBOT_GO_TEST_CMD           — run this shell command instead of go test
#                                   (its output goes through the same filter)
#   STOCKBOT_COVER_FUNC_OUTPUT      — use this string as go tool cover -func stdout
#                                   (variable must be set, including to empty)
#   STOCKBOT_COVER_FUNC_CMD         — run this shell command instead of go tool cover
#   STOCKBOT_COVERAGE_PROFILE       — cover profile path (default coverage.out)
#   STOCKBOT_GO_SHARD / STOCKBOT_COVERAGE_PARTS — CI's sharded run (see test-coverage.sh)
#
# Run all cases:  bash scripts/test-coverage_test.sh
# Run one case:  bash scripts/test-coverage_test.sh e

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SOURCE="${STOCKBOT_COVERAGE_SOURCE:-${ROOT}/scripts/test-coverage.sh}"
RUN_CASE="${1:-all}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

want_case() {
  local c="$1"
  [[ "$RUN_CASE" == "all" || "$RUN_CASE" == "$c" ]]
}

grep -q -F 'set -euo pipefail' "$SOURCE" || fail "test-coverage.sh must use pipefail"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

make_copy() {
  local threshold="$1"
  local dest="$2"
  sed "s/^COVERAGE_THRESHOLD=.*/COVERAGE_THRESHOLD=${threshold}/" "$SOURCE" >"$dest"
  chmod +x "$dest"
}

threshold_line() {
  grep '^COVERAGE_THRESHOLD=' "$1"
}

run_script() {
  local script="$1"
  local expect="$2"
  local dir="$tmp/cases/${3:?}"
  mkdir -p "$dir"
  set +e
  STOCKBOT_COVERAGE_SKIP_GO_TEST=1 \
    bash "$script" >"$dir/stdout" 2>"$dir/stderr"
  local code=$?
  set -e
  if [ "$code" -ne "$expect" ]; then
    echo "stdout: $(cat "$dir/stdout")" >&2
    echo "stderr: $(cat "$dir/stderr")" >&2
    fail "${3} exited $code, want $expect"
  fi
  printf '%s' "$dir"
}

assert_threshold_unchanged() {
  local script="$1"
  local before="$2"
  local name="$3"
  local after
  after=$(threshold_line "$script")
  if [ "$before" != "$after" ]; then
    fail "$name changed threshold: before=$before after=$after"
  fi
}

script="$tmp/test-coverage.sh"
make_copy 85.0 "$script"
before=$(threshold_line "$script")

if want_case a; then
  # (a) cover output with no total line -> non-zero
  export STOCKBOT_COVER_FUNC_OUTPUT=$'stale/pkg.go:1: dead 0.0% of statements'
  unset STOCKBOT_COVER_FUNC_CMD
  no_total=$(run_script "$script" 1 no-total)
  grep -q 'no total:' "$no_total/stderr" || fail "no-total missing error message"
  assert_threshold_unchanged "$script" "$before" no-total
fi

if want_case b; then
  # (b) cover command exits non-zero -> non-zero
  unset STOCKBOT_COVER_FUNC_OUTPUT
  export STOCKBOT_COVER_FUNC_CMD='printf "cover: open stale: no such file\n" >&2; exit 1'
  cmd_fail=$(run_script "$script" 1 cover-cmd-fail)
  grep -q 'go tool cover -func failed' "$cmd_fail/stderr" || fail "cover-cmd-fail missing error message"
  assert_threshold_unchanged "$script" "$before" cover-cmd-fail
fi

if want_case c; then
  # (c) well above the floor -> pass, and the script file is untouched
  export STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 95.0%'
  unset STOCKBOT_COVER_FUNC_CMD
  cp "$script" "$tmp/before-c.sh"
  pass_dir=$(run_script "$script" 0 above-floor)
  grep -q 'PASS: coverage 95.0% (floor 85.0%)' "$pass_dir/stdout" || fail "above-floor did not pass: $(cat "$pass_dir/stdout")"
  cmp -s "$script" "$tmp/before-c.sh" || fail "above-floor modified the script"
fi

if want_case d; then
  # (d) just below the floor -> fail with the floor message
  export STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 84.9%'
  below=$(run_script "$script" 1 below-floor)
  grep -q 'FAIL: coverage 84.9% is below the floor 85.0%' "$below/stdout" \
    || fail "below-floor missing fail message: $(cat "$below/stdout")"
  assert_threshold_unchanged "$script" "$before" below-floor
fi

if want_case l; then
  # (l) exactly at the floor -> pass
  export STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 85.0%'
  unset STOCKBOT_COVER_FUNC_CMD
  at=$(run_script "$script" 0 at-floor)
  grep -q 'PASS: coverage 85.0% (floor 85.0%)' "$at/stdout" || fail "at-floor did not pass: $(cat "$at/stdout")"
fi

if want_case e; then
  # (e) total: line with no parseable percent -> non-zero
  export STOCKBOT_COVER_FUNC_OUTPUT='total:'
  unset STOCKBOT_COVER_FUNC_CMD
  empty_pct=$(run_script "$script" 1 empty-total-percent)
  grep -q 'could not parse total coverage' "$empty_pct/stderr" \
    || fail "empty-total-percent missing parse error"
  assert_threshold_unchanged "$script" "$before" empty-total-percent
fi

run_go_test_cmd() {
  local cmd="$1"
  local expect="$2"
  local dir="$tmp/cases/${3:?}"
  mkdir -p "$dir"
  set +e
  STOCKBOT_GO_TEST_CMD="$cmd" \
    STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 85.5%' \
    bash "$script" >"$dir/stdout" 2>"$dir/stderr"
  local code=$?
  set -e
  if [ "$code" -ne "$expect" ]; then
    echo "stdout: $(cat "$dir/stdout")" >&2
    echo "stderr: $(cat "$dir/stderr")" >&2
    fail "${3} exited $code, want $expect"
  fi
  printf '%s' "$dir"
}

if want_case g; then
  # (g) passing go test: only the one-line summary is printed. Passing-package
  # lines, per-package coverage and module downloads are all dropped.
  make_copy 85.0 "$script"
  unset STOCKBOT_COVER_FUNC_OUTPUT STOCKBOT_COVER_FUNC_CMD
  quiet=$(run_go_test_cmd "$(cat <<'CMD'
echo "go: downloading github.com/google/uuid v1.6.0" >&2
printf 'ok  \tgithub.com/x/a\t1.0s\tcoverage: 1.4%% of statements in github.com/x/a, github.com/x/b\n'
printf '?   \tgithub.com/x/c\t[no test files]\n'
printf 'ok  \tgithub.com/x/b\t0.5s\tcoverage: 9.9%% of statements in github.com/x/a, github.com/x/b'
CMD
)" 0 quiet-output)
  [ "$(cat "$quiet/stdout")" = 'PASS: coverage 85.5% (floor 85.0%)' ] \
    || fail "quiet-output: want only the summary line, got: $(cat "$quiet/stdout")"
fi

if want_case h; then
  # (h) failing go test -> non-zero exit; the failing test, its message and
  # the failing package are shown, the passing package is not.
  make_copy 85.0 "$script"
  before_h=$(threshold_line "$script")
  unset STOCKBOT_COVER_FUNC_OUTPUT STOCKBOT_COVER_FUNC_CMD
  failing=$(run_go_test_cmd "$(cat <<'CMD'
printf 'ok  \tgithub.com/x/b\t0.5s\tcoverage: 9.9%% of statements in github.com/x/a, github.com/x/b\n'
printf -- '--- FAIL: TestX (0.01s)\n    x_test.go:9: boom\n'
printf 'FAIL\ncoverage: 4.1%% of statements in github.com/x/a, github.com/x/b\n'
printf 'FAIL\tgithub.com/x/a\t0.1s\n'
exit 1
CMD
)" 1 go-test-fail)
  grep -q -- '--- FAIL: TestX' "$failing/stdout" || fail "go-test-fail hid the failing test"
  grep -q 'x_test.go:9: boom' "$failing/stdout" || fail "go-test-fail hid the failure message"
  grep -q $'^FAIL\tgithub.com/x/a' "$failing/stdout" || fail "go-test-fail hid the failing package"
  grep -q 'github.com/x/b' "$failing/stdout" && fail "go-test-fail showed a passing package"
  grep -q 'PASS:' "$failing/stdout" && fail "go-test-fail went on to pass the threshold check"
  assert_threshold_unchanged "$script" "$before_h" go-test-fail
fi

if want_case i; then
  # (i) check_gofmt fails on an unformatted file, naming it, and passes once formatted.
  if ! command -v gofmt >/dev/null 2>&1; then
    echo "skip (i): gofmt is not installed"
  else
    gofmt_fn=$(sed -n '/^check_gofmt() {$/,/^}$/p' "$SOURCE")
    [ -n "$gofmt_fn" ] || fail "test-coverage.sh no longer defines check_gofmt"
    eval "$gofmt_fn"
    pkg="$tmp/gofmt-pkg"
    mkdir -p "$pkg"
    printf 'package m\n\nfunc  A() {}\n' >"$pkg/a.go"
    if check_gofmt "$pkg" 2>"$tmp/gofmt-stderr"; then
      fail "check_gofmt passed an unformatted file"
    fi
    grep -q "$pkg/a.go" "$tmp/gofmt-stderr" || fail "check_gofmt did not name the file: $(cat "$tmp/gofmt-stderr")"
    gofmt -w "$pkg/a.go"
    check_gofmt "$pkg" || fail "check_gofmt failed a formatted file"
  fi
fi

if want_case j; then
  # (j) a shard runs its tests and stops: no threshold check,
  # however low its own coverage, and its profile is kept for the merge.
  make_copy 85.0 "$script"
  before_j=$(threshold_line "$script")
  dir="$tmp/cases/shard-pass"
  mkdir -p "$dir"
  printf 'mode: atomic\nx.go:1.1,2.2 1 1\n' >"$dir/shard.out"
  set +e
  STOCKBOT_GO_SHARD=2/3 \
    STOCKBOT_GO_TEST_CMD="printf 'ok  \tgithub.com/x/a\t1.0s\n'" \
    STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 10.0%' \
    STOCKBOT_COVERAGE_PROFILE="$dir/shard.out" \
    bash "$script" >"$dir/stdout" 2>"$dir/stderr"
  code=$?
  set -e
  [ "$code" -eq 0 ] || fail "shard-pass exited $code: $(cat "$dir/stdout" "$dir/stderr")"
  grep -q 'Shard 2/3 passed' "$dir/stdout" || fail "shard-pass did not report the shard"
  grep -qE 'PASS: coverage|FAIL: coverage' "$dir/stdout" && fail "shard-pass ran the threshold check"
  [ -s "$dir/shard.out" ] || fail "shard-pass deleted its profile before the merge"
  assert_threshold_unchanged "$script" "$before_j" shard-pass

  # A failing test in a shard still fails the shard.
  set +e
  STOCKBOT_GO_SHARD=1/3 \
    STOCKBOT_GO_TEST_CMD="printf -- '--- FAIL: TestX\n'; exit 1" \
    STOCKBOT_COVERAGE_PROFILE="$dir/shard.out" \
    bash "$script" >"$dir/stdout2" 2>&1
  code=$?
  set -e
  [ "$code" -ne 0 ] || fail "shard-fail passed with a failing test"
fi

if want_case k; then
  # (k) the merge joins every shard's profile under one mode line, ignores
  # other files, and the threshold is checked on the result.
  make_copy 85.0 "$script"
  dir="$tmp/cases/merge"
  mkdir -p "$dir/parts/go-coverage-1" "$dir/parts/go-coverage-2"
  printf 'mode: atomic\na.go:1.1,2.2 1 1\nb.go:1.1,2.2 1 0\n' >"$dir/parts/go-coverage-1/coverage.out"
  printf 'mode: atomic\na.go:1.1,2.2 1 0\nb.go:1.1,2.2 1 3\n' >"$dir/parts/go-coverage-2/coverage.out"
  echo 'not a profile' >"$dir/parts/go-coverage-2/notes.txt"
  set +e
  STOCKBOT_COVERAGE_SKIP_GO_TEST=1 \
    STOCKBOT_COVERAGE_PARTS="$dir/parts" \
    STOCKBOT_COVERAGE_PROFILE="$dir/merged.out" \
    STOCKBOT_COVER_FUNC_CMD="cp '$dir/merged.out' '$dir/seen.out'; echo 'total: (statements) 84.0%'" \
    bash "$script" >"$dir/stdout" 2>"$dir/stderr"
  code=$?
  set -e
  [ "$code" -eq 1 ] || fail "merge: want the threshold to fail on 84.0%, exit $code"
  grep -q 'FAIL: coverage 84.0%' "$dir/stdout" || fail "merge: threshold not checked: $(cat "$dir/stdout")"
  [ "$(grep -c '^mode:' "$dir/seen.out")" -eq 1 ] || fail "merge: want one mode line: $(cat "$dir/seen.out")"
  [ "$(head -n 1 "$dir/seen.out")" = 'mode: atomic' ] || fail "merge: mode line not first"
  [ "$(grep -c '\.go:' "$dir/seen.out")" -eq 4 ] || fail "merge: lost a block: $(cat "$dir/seen.out")"
  grep -q 'not a profile' "$dir/seen.out" && fail "merge: read a non-profile file"

  # No profiles at all is an error, not a pass.
  mkdir -p "$dir/empty"
  set +e
  STOCKBOT_COVERAGE_SKIP_GO_TEST=1 STOCKBOT_COVERAGE_PARTS="$dir/empty" \
    STOCKBOT_COVERAGE_PROFILE="$dir/none.out" STOCKBOT_COVER_FUNC_OUTPUT=$'total: (statements) 99.0%' \
    bash "$script" >"$dir/stdout3" 2>&1
  code=$?
  set -e
  [ "$code" -ne 0 ] || fail "merge: passed with no profiles"
  grep -q 'no coverage profiles' "$dir/stdout3" || fail "merge: unclear error: $(cat "$dir/stdout3")"
fi

if want_case l; then
  # (l) a shard holding pieces of a split package makes one go test call per piece
  # (with its -run / -skip flag) and merges every profile into the shard's one.
  make_copy 85.0 "$script"
  # go_shards.py finds the package's tests relative to its own location, so run
  # the copy from a scripts/ folder beside a link to the real internal/.
  dir="$tmp/cases/split-shard"
  mkdir -p "$dir/bin" "$dir/repo/scripts"
  cp "$(dirname "$SOURCE")/go_shards.py" "$dir/repo/scripts/go_shards.py"
  cp "$script" "$dir/repo/scripts/test-coverage.sh"
  ln -s "$ROOT/internal" "$dir/repo/internal"
  script="$dir/repo/scripts/test-coverage.sh"
  cat >"$dir/bin/go" <<'FAKE'
#!/bin/bash
case "$1" in
  list)
    if [ "$2" = "-f" ]; then echo "$FAKE_GO_DIR"; exit 0; fi
    printf '%s\n' github.com/Rhionin/stockbot/internal/server github.com/Rhionin/stockbot/internal/app
    ;;
  test)
    shift
    printf '%s\n' "$*" >>"$FAKE_GO_CALLS"
    profile=""
    for a in "$@"; do case "$a" in -coverprofile=*) profile=${a#-coverprofile=};; esac; done
    n=$(wc -l <"$FAKE_GO_CALLS")
    printf 'mode: atomic\nblock%s.go:1.1,2.2 1 1\n' "$n" >"$profile"
    ;;
esac
FAKE
  chmod +x "$dir/bin/go"
  : >"$dir/calls"
  for shard in 1/3 2/3 3/3; do
    set +e
    PATH="$dir/bin:$PATH" FAKE_GO_CALLS="$dir/calls" FAKE_GO_DIR="$dir/bin" STOCKBOT_GO_SHARD=$shard \
      STOCKBOT_COVERAGE_PROFILE="$dir/shard.out" \
      bash "$script" >"$dir/stdout" 2>&1
    code=$?
    set -e
    [ "$code" -eq 0 ] || fail "split-shard $shard exited $code: $(cat "$dir/stdout")"
    cp "$dir/shard.out" "$dir/shard-${shard%/*}.out"
  done
  [ "$(grep -c -- ' -run ' "$dir/calls")" -eq 2 ] || fail "split-shard: want two -run calls: $(cat "$dir/calls")"
  [ "$(grep -c -- ' -skip ' "$dir/calls")" -eq 1 ] || fail "split-shard: want one -skip call: $(cat "$dir/calls")"
  [ "$(grep -c ' github.com/Rhionin/stockbot/internal/server$' "$dir/calls")" -eq 3 ] || fail "split-shard: server not run in three pieces"
  [ "$(grep -c ' github.com/Rhionin/stockbot/internal/app$' "$dir/calls")" -eq 1 ] || fail "split-shard: app not run once"
  [ "$(cat "$dir"/shard-?.out | grep -c '^mode:')" -eq 3 ] || fail "split-shard: each shard profile needs one mode line"
  [ "$(cat "$dir"/shard-?.out | grep -c '\.go:')" -eq 4 ] || fail "split-shard: lost a profile block"
  ls "$dir"/shard.out.piece* >/dev/null 2>&1 && fail "split-shard: left piece profiles behind"
fi

echo "test-coverage_test ok"
