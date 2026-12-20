#!/usr/bin/env bash
# Tests for scripts/wait-for-checks.sh against a fake `gh` that replays a
# sequence of `gh pr checks --json` answers, one per poll.
#
# Run: bash scripts/wait-for-checks_test.sh

set -euo pipefail
# Agent jobs export this; the cases set it themselves.
unset STOCKBOT_CHECKS_IGNORE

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
printf '%s\n' "$*" >"$FAKE_DIR/args"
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

# Checks from the advisory Test metrics workflow are not waited on and do not
# fail the wait, whatever their job names; real checks in the same payload still count.
M_PEND='{"name":"Metrics (head)","workflow":"Test metrics","bucket":"pending","link":"https://github.com/o/r/actions/runs/555/job/5"}'
M_FAIL='{"name":"Sticky pull request comment","workflow":"Test metrics","bucket":"fail","link":"https://github.com/o/r/actions/runs/555/job/6"}'
GO_PASS='{"name":"Go","workflow":"CI","bucket":"pass","link":"https://github.com/o/r/actions/runs/111/job/1"}'
GO_PEND='{"name":"Go","workflow":"CI","bucket":"pending","link":"https://github.com/o/r/actions/runs/111/job/1"}'
GO_FAIL='{"name":"Go","workflow":"CI","bucket":"fail","link":"https://github.com/o/r/actions/runs/111/job/1"}'
d=$(run metrics-pending-ignored 0 "[${GO_PASS},${M_PEND}]")
grep -q '^Checks: pass=1$' "$d/out" || fail "metrics-pending-ignored: $(cat "$d/out")"
# Real gh omits fields that aren't requested, so the filter needs `workflow` asked for.
grep -q -- '--json [^ ]*workflow' "$d/args" || fail "metrics-pending-ignored: workflow field not requested: $(cat "$d/args")"
d=$(run metrics-fail-ignored 0 "[${GO_PASS},${M_FAIL}]")
grep -q '^Checks: pass=1$' "$d/out" || fail "metrics-fail-ignored: $(cat "$d/out")"
d=$(TIMEOUT=0 run real-pending-with-metrics 2 "[${GO_PEND},${M_PEND}]")
grep -q 'pending: Go' "$d/out" || fail "real-pending-with-metrics: $(cat "$d/out")"
grep -q 'Metrics' "$d/out" && fail "real-pending-with-metrics: listed a metrics check"
d=$(run real-fail-with-metrics 1 "[${GO_FAIL},${M_FAIL}]")
grep -q '^FAIL: Go$' "$d/out" || fail "real-fail-with-metrics: $(cat "$d/out")"
grep -q 'Sticky' "$d/out" && fail "real-fail-with-metrics: listed a metrics check"

# Still pending at the timeout: exit 2 and name what is pending.
d=$(TIMEOUT=0 run timeout 2 "$PEND")
grep -q 'Timed out' "$d/out" || fail "timeout: missing message: $(cat "$d/out")"
grep -q 'pending: Go' "$d/out" || fail "timeout: missing pending check: $(cat "$d/out")"

echo "wait-for-checks_test ok"
