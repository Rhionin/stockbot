#!/usr/bin/env bash
# Wait for a pull request's checks without streaming a status table, then print
# one summary: counts, and each failing check with the command to read its log.
#
# `gh pr checks --watch` reprints every check on each refresh. In an agent's
# context that repeats for the whole CI run, so agents use this instead.
#
# Usage: scripts/wait-for-checks.sh <pr-number>
# Exit: 0 all passed or skipped, 1 a check failed or was cancelled, 2 timed out.
#
# Checks from the advisory "Test metrics" workflow (.github/workflows/test-metrics.yml)
# are always left out, whatever their job names: they never block a merge, so a
# pending or failed one doesn't hold up or fail the wait. They're matched by the
# workflow name that `gh pr checks --json workflow` reports.
#
# STOCKBOT_CHECKS_INTERVAL  seconds between polls (default 60)
# STOCKBOT_CHECKS_TIMEOUT   give up after this many seconds (default 5400)
# STOCKBOT_CHECKS_IGNORE    comma-separated check names to leave out. An agent job
#                           started by a PR event is itself a check on that PR and
#                           can't finish while it waits, so it passes its own name.

set -euo pipefail

pr="${1:?usage: scripts/wait-for-checks.sh <pr-number>}"
interval="${STOCKBOT_CHECKS_INTERVAL:-60}"
timeout="${STOCKBOT_CHECKS_TIMEOUT:-5400}"
start=$SECONDS

poll() {
    local out
    # gh exits non-zero while checks are pending or before any are reported;
    # the JSON on stdout is what matters.
    out=$(gh pr checks "$pr" --json name,bucket,link,workflow 2>/dev/null || true)
    if jq -e 'type == "array"' >/dev/null 2>&1 <<<"$out"; then
        jq -c --arg ignore "${STOCKBOT_CHECKS_IGNORE:-}" \
            '($ignore | split(",") | map(gsub("^ +| +$"; ""))) as $skip
             | map(select((.workflow // "") != "Test metrics" and (.name as $n | $skip | index($n) | not)))' <<<"$out"
    else
        printf '[]'
    fi
}

pending_count() {
    jq '[.[] | select(.bucket == "pending")] | length' <<<"$1"
}

# Workflows can register their checks a little after others finish, so a run
# counts as done only when two polls in a row show checks and none pending.
settled=0
json='[]'
while :; do
    json=$(poll)
    if [ "$json" != "[]" ] && [ "$(pending_count "$json")" -eq 0 ]; then
        settled=$((settled + 1))
        if [ "$settled" -ge 2 ]; then
            break
        fi
    else
        settled=0
    fi
    if (( SECONDS - start >= timeout )); then
        echo "Timed out after ${timeout}s waiting for checks on #${pr}."
        jq -r '.[] | select(.bucket == "pending") | "  pending: \(.name)"' <<<"$json"
        exit 2
    fi
    sleep "$interval"
done

jq -r 'group_by(.bucket) | map("\(.[0].bucket)=\(length)") | join(" ")' <<<"$json" | sed 's/^/Checks: /'

failures=$(jq -r '.[] | select(.bucket == "fail" or .bucket == "cancel") | "\(.bucket)\t\(.name)\t\(.link)"' <<<"$json")
if [ -z "$failures" ]; then
    exit 0
fi

while IFS=$'\t' read -r bucket name link; do
    echo "$(tr "[:lower:]" "[:upper:]" <<<"$bucket"): ${name}"
    run_id=$(sed -n 's#.*/actions/runs/\([0-9]*\).*#\1#p' <<<"$link")
    if [ -n "$run_id" ]; then
        echo "  log: gh run view ${run_id} --log-failed | tail -n 150"
    elif [ -n "$link" ]; then
        echo "  ${link}"
    fi
done <<<"$failures"
exit 1
