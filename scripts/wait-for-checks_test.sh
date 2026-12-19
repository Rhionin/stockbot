#!/usr/bin/env bash
# Tests for scripts/wait-for-checks.sh against a fake `gh` that replays a
# sequence of `gh pr checks --json` answers, one per poll.
#
# Run: bash scripts/wait-for-checks_test.sh

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SOURCE="${ROOT}/scripts/wait-for-checks.sh"

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/bin"
cat >"$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
# Replays $FAKE_DIR/1.json, 2.json, ...; the last answer repeats.
n=$(( $(cat "$FAKE_DIR/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" >"$FAKE_DIR/count"
f="$FAKE_DIR/$n.json"
[ -f "$f" ] || f=$(ls "$FAKE_DIR"/*.json | sort -V | tail -1)
cat "$f"
# Like gh: non-zero while anything is pending or nothing is reported.
grep -q '"pending"' "$f" && exit 8
grep -q '^\[\]$' "$f" && exit 1
exit 0
EOF
chmod +x "$tmp/bin/gh"

# run <case> <expected-exit> <answer>...
run() {
    local name="$1" expect="$2"
    shift 2
    local dir="$tmp/$name" i=1 code
    mkdir -p "$dir"
    for a in "$@"; do
        printf '%s\n' "$a" >"$dir/$i.json"
        i=$((i + 1))
    done
    set +e
    PATH="$tmp/bin:$PATH" FAKE_DIR="$dir" STOCKBOT_CHECKS_INTERVAL=0 \
        STOCKBOT_CHECKS_TIMEOUT="${TIMEOUT:-60}" \
        bash "$SOURCE" 42 >"$dir/out" 2>&1
    code=$?
    set -e
    [ "$code" -eq "$expect" ] || fail "${name}: exit ${code}, want ${expect}; output: $(cat "$dir/out")"
    printf '%s' "$dir"
}

PEND='[{"name":"Go","bucket":"pending","link":"https://github.com/o/r/actions/runs/111/job/1"}]'
PASS1='[{"name":"Go","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"}]'
PASS2='[{"name":"Go","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"},{"name":"Docs","bucket":"skipping","link":""}]'
LATE='[{"name":"Go","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"},{"name":"Late","bucket":"pending","link":"https://github.com/o/r/actions/runs/222/job/2"}]'
LATE_FAIL='[{"name":"Go","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"},{"name":"Late","bucket":"fail","link":"https://github.com/o/r/actions/runs/222/job/2"}]'

# Pending, then green: exit 0 with a one-line summary and no per-poll output.
d=$(run pending-then-pass 0 "$PEND" "$PEND" "$PASS2")
grep -q '^Checks: pass=1 skipping=1$' "$d/out" || fail "pending-then-pass: summary: $(cat "$d/out")"
[ "$(wc -l <"$d/out")" -eq 1 ] || fail "pending-then-pass: printed more than the summary: $(cat "$d/out")"

# No checks reported yet, then green.
d=$(run none-then-pass 0 '[]' "$PASS1")
grep -q '^Checks: pass=1$' "$d/out" || fail "none-then-pass: summary: $(cat "$d/out")"

# A check that registers after the others finished is still waited for, and
# its failure is reported with the command to read its log.
d=$(run late-check-fails 1 "$PASS1" "$LATE" "$LATE" "$LATE_FAIL")
grep -q '^FAIL: Late$' "$d/out" || fail "late-check-fails: missing FAIL line: $(cat "$d/out")"
grep -q 'gh run view 222 --log-failed | tail -n 150' "$d/out" || fail "late-check-fails: missing log command: $(cat "$d/out")"
grep -q 'Go' <(grep -v '^Checks:' "$d/out") && fail "late-check-fails: listed a passing check as failed"

# Cancelled counts as failed.
d=$(run cancelled 1 '[{"name":"Build","bucket":"cancel","link":"https://github.com/o/r/actions/runs/333/job/3"}]')
grep -q '^CANCEL: Build$' "$d/out" || fail "cancelled: missing CANCEL line: $(cat "$d/out")"

# Non-JSON output from gh is treated as "nothing yet", not a crash.
d=$(run garbage-then-pass 0 'no checks reported on the branch' "$PASS1")
grep -q '^Checks: pass=1$' "$d/out" || fail "garbage-then-pass: summary: $(cat "$d/out")"

# The caller's own job is a check that stays pending while it waits; once it is
# ignored, the rest passing is enough. Without the ignore the same answers time out.
SELF='[{"name":"Go","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"},{"name":"Foreman reviewer","bucket":"pending","link":"https://github.com/o/r/actions/runs/444/job/4"}]'
d=$(STOCKBOT_CHECKS_IGNORE="Builder, Foreman reviewer" run ignores-own-job 0 "$SELF")
grep -q '^Checks: pass=1$' "$d/out" || fail "ignores-own-job: summary: $(cat "$d/out")"
d=$(TIMEOUT=0 run own-job-not-ignored 2 "$SELF")
grep -q 'pending: Foreman reviewer' "$d/out" || fail "own-job-not-ignored: $(cat "$d/out")"

# Still pending at the timeout: exit 2 and name what is pending.
d=$(TIMEOUT=0 run timeout 2 "$PEND")
grep -q 'Timed out' "$d/out" || fail "timeout: missing message: $(cat "$d/out")"
grep -q 'pending: Go' "$d/out" || fail "timeout: missing pending check: $(cat "$d/out")"

echo "wait-for-checks_test ok"
