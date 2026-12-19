#!/usr/bin/env bash
# Point :latest and :master at this commit when it is still the tip of master.
# The immutable sha tags are already in the registry. Compare to the tip:
# a commit that master has moved past is still an ancestor of master, so an
# ancestry check would still move :latest.

set -euo pipefail

# Set by the Actions step that runs this script.
# shellcheck disable=SC2154
sha="${GITHUB_SHA:?}"
# shellcheck disable=SC2154
output="${GITHUB_OUTPUT:?}"
# shellcheck disable=SC2154
summary="${GITHUB_STEP_SUMMARY:?}"

record() {
  printf '%s\n' "$1"
  printf '%s\n' "::notice::$1"
  printf '%s\n' "$1" >> "$summary"
}

tip="$(git ls-remote origin refs/heads/master | awk 'NR == 1 { print $1 }')"
if [ -z "${tip}" ]; then
  echo "Could not read refs/heads/master from origin." >&2
  exit 1
fi

if [ "${tip}" != "${sha}" ]; then
  echo "publish=false" >> "$output"
  record "${sha} is not the tip of master (${tip}). Pushed the immutable tag only; leaving :latest and :master unchanged and skipping the deploy hook. Re-run the master workflow for ${tip}."
  exit 0
fi

# GHCR sometimes does not serve a tag the previous step pushed a moment ago.
# Retry only that "not found" read, with growing pauses; any other error fails now.
RETRY_SLEEP="${RETRY_SLEEP:-sleep}"

move_tags() {
  local image="$1" attempt delay=2 err
  err="$(mktemp)"
  for attempt in 1 2 3 4 5; do
    if docker buildx imagetools create \
      --tag "ghcr.io/rhionin/${image}:latest" \
      --tag "ghcr.io/rhionin/${image}:master" \
      "ghcr.io/rhionin/${image}:${sha}" 2> "$err"; then
      rm -f "$err"
      return 0
    fi
    cat "$err" >&2
    if ! grep -qi 'not found' "$err"; then
      rm -f "$err"
      return 1
    fi
    if [ "$attempt" -lt 5 ]; then
      echo "ghcr.io/rhionin/${image}:${sha} is not available yet; retrying in ${delay}s." >&2
      "$RETRY_SLEEP" "$delay"
      delay=$((delay * 2))
    fi
  done
  rm -f "$err"
  echo "Gave up after 5 attempts: ghcr.io/rhionin/${image}:${sha} was not found in the registry." >&2
  return 1
}

# Sidecar first. A failure on the pantry move then leaves pantry on the previous tip.
move_tags pantry-grocy-sync  # moves pantry-grocy-sync:latest and :master
move_tags pantry

echo "publish=true" >> "$output"
record "Moved :latest and :master to ${sha}, the tip of master."
