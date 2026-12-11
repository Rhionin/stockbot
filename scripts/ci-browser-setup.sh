#!/usr/bin/env bash
# Retry transient network failures and stalled downloads in CI dependency
# installation, never test execution.
#
# Root work runs under a root-owned `timeout`: a runner-owned one cannot signal
# root apt processes, which then keep the log pipe open past the deadline.
set -uo pipefail

limit=${CI_SETUP_ATTEMPT_SECONDS:-180}
kill_after=${CI_SETUP_KILL_AFTER_SECONDS:-10}
max_attempts=${CI_SETUP_MAX_ATTEMPTS:-3}
playwright=node_modules/.bin/playwright

# Each command gets what is left of the attempt's deadline.
bounded() {
    local remaining=$((deadline - SECONDS))
    if ((remaining <= 0)); then
        return 124
    fi
    timeout --kill-after="${kill_after}s" "${remaining}s" "$@"
}

as_root() {
    local remaining=$((deadline - SECONDS))
    if ((remaining <= 0)); then
        return 124
    fi
    sudo env "PATH=$PATH" ${APT_CONFIG:+"APT_CONFIG=$APT_CONFIG"} \
        timeout --kill-after="${kill_after}s" "${remaining}s" "$@"
}

install_once() {
    deadline=$((SECONDS + limit))
    case "$1" in
        poppler)
            as_root apt-get -o APT::Update::Error-Mode=any update || return "$?"
            as_root apt-get install -y poppler-utils
            ;;
        chromium)
            # As root, Playwright runs apt-get itself instead of through sudo.
            as_root "$playwright" install-deps chromium || return "$?"
            bounded "$playwright" install chromium
            ;;
        chromium-deps) as_root "$playwright" install-deps chromium ;;
    esac
}

valid_mode() {
    case "$1" in
        poppler | chromium | chromium-deps) return 0 ;;
        *) return 1 ;;
    esac
}

if [[ $# -eq 2 && "$1" == --once ]]; then
    valid_mode "$2" || exit 2
    install_once "$2"
    exit "$?"
fi

if [[ $# -ne 1 ]]; then
    printf 'Usage: %s {poppler|chromium|chromium-deps}\n' "$0" >&2
    exit 2
fi
mode=$1
if ! valid_mode "$mode"; then
    printf 'Unknown browser setup mode: %s\n' "$mode" >&2
    exit 2
fi

work=$(mktemp -d) || exit 1
trap 'rm -rf "$work"' EXIT
log=$work/log
# Read by apt before its own configuration; retries dropped connections.
export APT_CONFIG=$work/apt.conf
printf 'Acquire::Retries "3";\nAcquire::http::Timeout "30";\nAcquire::https::Timeout "30";\n' >"$APT_CONFIG"

# Names the failure on the run page so it is not mistaken for a test failure.
fail() {
    printf '::error title=CI setup failure (%s)::mode=%s attempts=%s last_status=%s\n' \
        "$2" "$mode" "$attempt" "$1"
    exit "$1"
}

for ((attempt = 1; attempt <= max_attempts; attempt++)); do
    started=$SECONDS
    CI_SETUP_ATTEMPT_SECONDS=$limit bash "$0" --once "$mode" 2>&1 | tee "$log"
    statuses=("${PIPESTATUS[@]}")
    status=${statuses[0]}
    if [[ ${statuses[1]} -ne 0 ]]; then
        exit "${statuses[1]}"
    fi
    duration=$((SECONDS - started))
    dns=false
    if grep -Eqi 'Temporary failure resolving|Could not resolve (host|proxy)|EAI_AGAIN' "$log"; then
        dns=true
    fi
    transient=false
    if grep -Eqi 'Connection timed out|Connection failed|Could not connect|Connection reset|Unable to fetch some archives' "$log"; then
        transient=true
    fi
    # 124 comes only from timeout. 137 is ours only after the deadline passed;
    # sooner, it is the runner killing the step.
    timed_out=false
    if [[ $status -eq 124 ]] || [[ $status -eq 137 && $duration -ge $limit ]]; then
        timed_out=true
    fi
    printf 'ci_browser_setup mode=%s attempt=%s status=%s duration_seconds=%s dns_failure=%s timed_out=%s transient_failure=%s\n' \
        "$mode" "$attempt" "$status" "$duration" "$dns" "$timed_out" "$transient"
    if [[ $status -eq 0 ]]; then
        exit 0
    fi
    if grep -Eqi 'Unable to locate package|Hash Sum mismatch|not signed|NO_PUBKEY|does not have a Release file|403 Forbidden|404 Not Found|EACCES|ENOSPC|Permission denied|No space left on device' "$log"; then
        fail "$status" "permanent, a re-run will not help"
    fi
    if [[ "$timed_out" != true ]]; then
        # Interrupts and killed processes are not network recovery opportunities.
        case "$status" in
            130 | 137 | 143) exit "$status" ;;
        esac
        if [[ "$dns" != true && "$transient" != true ]]; then
            fail "$status" "not a known network failure"
        fi
    fi
    if ((attempt == max_attempts)); then
        fail "$status" "network, safe to re-run"
    fi
    sleep $((15 * attempt)) || exit "$?"
    # A kill during unpack can leave dpkg half-configured for the next attempt.
    sudo timeout --kill-after="${kill_after}s" 60s dpkg --configure -a
done
