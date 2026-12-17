#!/usr/bin/env bash
# Fake git and docker. Covers the tip match, a stale skip, a failed
# ls-remote, empty ls-remote output, and pipefail on that pipeline.

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SCRIPT="${ROOT}/scripts/publish-moving-tags.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

grep -q -F 'set -euo pipefail' "$SCRIPT" || fail "publisher must keep pipefail"
if grep -q -F 'git fetch' "$SCRIPT"; then
  fail "publisher must read the tip with ls-remote"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

cat > "$tmp/bin/git" << 'EOF'
#!/bin/bash
set -euo pipefail
if [ "${1:-}" != "ls-remote" ]; then
  echo "unexpected git: $*" >&2
  exit 1
fi
if [ "${FAKE_LS_FAIL:-}" = 1 ]; then
  if [ -n "${FAKE_LS_STDOUT:-}" ]; then
    printf '%s\n' "${FAKE_LS_STDOUT}"
  fi
  exit 1
fi
if [ -n "${FAKE_TIP:-}" ]; then
  printf '%s\trefs/heads/master\n' "${FAKE_TIP}"
fi
exit 0
EOF

# FAKE_DOCKER_MODE: ok, notfound (always), notfound2 (twice per image, then ok), other.
cat > "$tmp/bin/docker" << 'EOF'
#!/bin/bash
printf '%s\n' "$*" >> "${DOCKER_LOG:?}"
case "$*" in
  *pantry-grocy-sync*) image=sync ;;
  *) image=pantry ;;
esac
case "${FAKE_DOCKER_MODE:-ok}" in
  notfound)
    echo "ERROR: ghcr.io/rhionin/x: not found" >&2
    exit 1
    ;;
  notfound2)
    echo x >> "${DOCKER_LOG}.calls.${image}"
    if [ "$(wc -l < "${DOCKER_LOG}.calls.${image}")" -le 2 ]; then
      echo "ERROR: ghcr.io/rhionin/x: not found" >&2
      exit 1
    fi
    ;;
  other)
    echo "ERROR: denied: permission_denied" >&2
    exit 1
    ;;
esac
EOF
cat > "$tmp/bin/sleep" << 'EOF'
#!/bin/bash
printf '%s\n' "$1" >> "${DOCKER_LOG:?}.sleeps"
EOF
chmod +x "$tmp/bin/git" "$tmp/bin/docker" "$tmp/bin/sleep"

SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
OTHER=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

run_case() {
  local name="$1" expect="$2"
  local dir="$tmp/cases/$name"
  mkdir -p "$dir"
  export GITHUB_SHA="$SHA"
  export GITHUB_OUTPUT="$dir/output"
  export GITHUB_STEP_SUMMARY="$dir/summary"
  export DOCKER_LOG="$dir/docker"
  : > "$GITHUB_OUTPUT"
  : > "$GITHUB_STEP_SUMMARY"
  : > "$DOCKER_LOG"
  set +e
  rm -f "$DOCKER_LOG".*
  PATH="$tmp/bin:${PATH}" RETRY_SLEEP="$tmp/bin/sleep" bash "$SCRIPT" > "$dir/stdout" 2> "$dir/stderr"
  local code=$?
  set -e
  if [ "$code" -ne "$expect" ]; then
    echo "stdout: $(cat "$dir/stdout")" >&2
    echo "stderr: $(cat "$dir/stderr")" >&2
    fail "$name exited $code, want $expect"
  fi
  printf '%s' "$dir"
}

assert_no_docker() {
  local dir="$1" name="$2"
  if [ -s "$dir/docker" ]; then
    fail "$name moved tags"
  fi
}

export FAKE_LS_FAIL=0
export FAKE_LS_STDOUT=
export FAKE_TIP="$SHA"
export FAKE_DOCKER_MODE=ok
match=$(run_case match 0)
grep -q '^publish=true$' "$match/output" || fail "tip match did not publish"
grep -q '::notice::Moved :latest and :master to '"$SHA" "$match/stdout" || fail "tip match notice"
grep -q 'Moved :latest and :master to '"$SHA" "$match/summary" || fail "tip match summary"
first=$(sed -n '1p' "$match/docker")
second=$(sed -n '2p' "$match/docker")
case "$first" in
  *pantry-grocy-sync:latest*) ;;
  *) fail "grocy-sync tag was not first: $first" ;;
esac
case "$second" in
  *ghcr.io/rhionin/pantry:latest*) ;;
  *) fail "pantry tag was not second: $second" ;;
esac

export FAKE_TIP="$OTHER"
stale=$(run_case stale 0)
grep -q '^publish=false$' "$stale/output" || fail "stale commit published"
assert_no_docker "$stale" stale
grep -q '::notice::'"$SHA"' is not the tip of master ('"$OTHER"')' "$stale/stdout" || fail "stale notice"
grep -q 'leaving :latest and :master unchanged' "$stale/stdout" || fail "stale notice omitted the skip"
grep -q 'Re-run the master workflow for '"$OTHER" "$stale/stdout" || fail "stale notice omitted recovery"
grep -q 'leaving :latest and :master unchanged' "$stale/summary" || fail "stale summary"
grep -q 'Re-run the master workflow for '"$OTHER" "$stale/summary" || fail "stale summary omitted recovery"

export FAKE_TIP=
export FAKE_LS_FAIL=1
export FAKE_LS_STDOUT=
lsfail=$(run_case lsfail 1)
assert_no_docker "$lsfail" lsfail
if grep -q '^publish=' "$lsfail/output"; then
  fail "failed ls-remote wrote a publish output"
fi

export FAKE_LS_FAIL=0
empty=$(run_case empty 1)
assert_no_docker "$empty" empty
grep -q 'Could not read refs/heads/master' "$empty/stderr" || fail "empty ls-remote was silent"
if grep -q '^publish=' "$empty/output"; then
  fail "empty ls-remote wrote a publish output"
fi

# ls-remote prints the matching tip and then fails. Without pipefail the
# pipeline would succeed and this commit would move :latest.
export FAKE_LS_FAIL=1
export FAKE_LS_STDOUT="${SHA}"$'\t'"refs/heads/master"
pipe=$(run_case pipefail 1)
assert_no_docker "$pipe" pipefail

export FAKE_TIP="$SHA"
export FAKE_LS_FAIL=0
export FAKE_LS_STDOUT=
export FAKE_DOCKER_MODE=notfound2
retry=$(run_case retry 0)
grep -q '^publish=true$' "$retry/output" || fail "retry did not publish"
[ "$(grep -c 'pantry-grocy-sync:latest' "$retry/docker")" = 3 ] || fail "sidecar was not retried twice"
[ "$(grep -c 'rhionin/pantry:latest' "$retry/docker")" = 3 ] || fail "pantry was not retried twice"
[ "$(tr '\n' ' ' < "$retry/docker.sleeps")" = "2 4 2 4 " ] || fail "backoff was not 2s then 4s"

export FAKE_DOCKER_MODE=notfound
gone=$(run_case gone 1)
if grep -q '^publish=' "$gone/output"; then
  fail "missing tag wrote a publish output"
fi
[ "$(wc -l < "$gone/docker")" = 5 ] || fail "want 5 attempts"
if grep -q 'rhionin/pantry:latest' "$gone/docker"; then
  fail "pantry tags moved after the sidecar failed"
fi
[ "$(tr '\n' ' ' < "$gone/docker.sleeps")" = "2 4 8 16 " ] || fail "backoff was not 2, 4, 8, 16"
grep -q 'pantry-grocy-sync:'"$SHA" "$gone/stderr" || fail "failure did not name the tag"

export FAKE_DOCKER_MODE=other
denied=$(run_case denied 1)
[ "$(wc -l < "$denied/docker")" = 1 ] || fail "other error was retried"
if grep -q '^publish=' "$denied/output"; then
  fail "other error wrote a publish output"
fi
if grep -q 'rhionin/pantry:latest' "$denied/docker"; then
  fail "pantry tags moved after the sidecar failed"
fi
[ ! -e "$denied/docker.sleeps" ] || fail "other error slept"

echo "publish-moving-tags_test ok"
