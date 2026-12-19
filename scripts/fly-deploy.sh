#!/usr/bin/env bash
# Deploy an already-published image to Fly.io: flyctl deploy --image
# ghcr.io/rhionin/pantry:<sha>. Used by the Release deploy job and by the
# rollback workflow, so both validate the sha the same way.
#
# Usage: scripts/fly-deploy.sh <40-character lowercase hex commit sha>
# Needs flyctl on PATH and FLY_API_TOKEN in the environment (flyctl reads it).
# Prints "Fly deploy finished for <sha>" only after flyctl succeeds.

set -euo pipefail

sha="${1:-}"
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Give the full 40-character commit sha of a published image (lowercase hex)." >&2
  exit 2
fi

if [ -z "${FLY_API_TOKEN:-}" ]; then
  echo "FLY_API_TOKEN is empty or not set; add the repo secret first." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# One machine and one volume: the database is a single SQLite file.
flyctl deploy --config fly.toml --image "ghcr.io/rhionin/pantry:${sha}" --ha=false

echo "Fly deploy finished for ${sha}"
