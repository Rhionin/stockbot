#!/usr/bin/env bash
# Retry DNS failures in CI dependency installation, never test execution.
set -uo pipefail

install_once() {
    case "$1" in
        poppler)
            sudo apt-get -o APT::Update::Error-Mode=any update || return "$?"
            sudo apt-get install -y poppler-utils
            ;;
        chromium) npx playwright install --with-deps chromium ;;
        chromium-deps) npx playwright install-deps chromium ;;
    esac
}

if [[ $# -eq 2 && "$1" == --once ]]; then
    case "$2" in
        poppler | chromium | chromium-deps) install_once "$2"; exit "$?" ;;
        *) exit 2 ;;
    esac
fi

if [[ $# -ne 1 ]]; then
    printf 'Usage: %s {poppler|chromium|chromium-deps}\n' "$0" >&2
    exit 2
fi
mode=$1
case "$mode" in
    poppler | chromium | chromium-deps) ;;
    *) printf 'Unknown browser setup mode: %s\n' "$mode" >&2; exit 2 ;;
esac

log=$(mktemp) || exit 1
trap 'rm -f "$log"' EXIT

for attempt in 1 2; do
    started=$SECONDS
    timeout --kill-after=5s 180s bash "$0" --once "$mode" 2>&1 | tee "$log"
    statuses=("${PIPESTATUS[@]}")
    status=${statuses[0]}
    if [[ ${statuses[1]} -ne 0 ]]; then
        exit "${statuses[1]}"
    fi
    dns=false
    if grep -Eqi 'Temporary failure resolving|Could not resolve (host|proxy)|EAI_AGAIN' "$log"; then
        dns=true
    fi
    printf 'ci_browser_setup mode=%s attempt=%s status=%s duration_seconds=%s dns_failure=%s\n' \
        "$mode" "$attempt" "$status" "$((SECONDS - started))" "$dns"
    if [[ $status -eq 0 ]]; then
        exit 0
    fi
    if grep -Eqi 'Unable to locate package|Hash Sum mismatch|not signed|NO_PUBKEY|does not have a Release file|403 Forbidden|404 Not Found|EACCES|ENOSPC|Permission denied|No space left on device' "$log"; then
        exit "$status"
    fi
    # Interrupts and killed processes are not network recovery opportunities.
    case "$status" in
        130 | 137 | 143) exit "$status" ;;
    esac
    if [[ "$dns" != true || $attempt -eq 2 ]]; then
        exit "$status"
    fi
    sleep 15 || exit "$?"
done
