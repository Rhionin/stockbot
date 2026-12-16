#!/usr/bin/env bash
# The hub compose file runs the scan hub alone: no server, Caddy or
# cloudflared, and it mounts the scanner's input directory.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT/deploy"

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "hub_compose_test: docker compose is unavailable, skipping"
  exit 0
fi

config=$(docker compose -f docker-compose.hub.yml config --format json)
services=$(jq -r '.services | keys[]' <<<"$config")

[ "$services" = "hub" ] || { echo "FAIL: hub compose runs: $services" >&2; exit 1; }
for banned in pantry caddy caddy-tunnel cloudflared; do
  if jq -e --arg s "$banned" '.services[$s]' <<<"$config" >/dev/null; then
    echo "FAIL: hub compose must not run $banned" >&2
    exit 1
  fi
done
jq -e '.services.hub.volumes[] | select(.source == "/dev/input")' <<<"$config" >/dev/null \
  || { echo "FAIL: hub compose does not mount /dev/input" >&2; exit 1; }
jq -e '.services.hub.entrypoint[0] == "/usr/local/bin/stockbot-hub"' <<<"$config" >/dev/null \
  || { echo "FAIL: hub compose does not run the hub binary" >&2; exit 1; }
echo "hub_compose_test ok"
