#!/usr/bin/env bash
# The hub compose file runs the scan hub alone: no server, Caddy or
# cloudflared, and it mounts the scanner's input directory.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT/deploy"

# Static checks that need no docker.
awk '/^  hub:/{f=1} f' docker-compose.hub.yml | grep -q '^    mem_limit: ' \
  || { echo "FAIL: hub compose has no mem_limit" >&2; exit 1; }
awk '/^  hub:/{f=1} f' docker-compose.hub.yml | grep -q '^    healthcheck:' \
  || { echo "FAIL: hub compose has no healthcheck" >&2; exit 1; }
if grep -nE '(stop|rm|down|kill)[^#]*cloudflared' ../docs/ops/fly-cutover.md | grep -vi 'never'; then
  echo "FAIL: the runbook must not stop or remove cloudflared" >&2
  exit 1
fi
# shellcheck disable=SC2016
grep -q 'Never stop or remove `pantry-cloudflared`' ../docs/ops/fly-cutover.md \
  || { echo "FAIL: the runbook must say to keep pantry-cloudflared" >&2; exit 1; }
bash "$ROOT/deploy/hub_update_test.sh"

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
