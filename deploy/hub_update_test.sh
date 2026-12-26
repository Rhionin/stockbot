#!/usr/bin/env bash
# hub-update.sh pulls and recreates only the hub, using a fake docker on PATH.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat >"$tmp/bin/docker" <<'F'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_DOCKER_LOG"
if [ "$1" = inspect ]; then echo "${FAKE_HEALTH:-healthy}"; fi
F
chmod +x "$tmp/bin/docker"

run() {
  : >"$tmp/log"
  PATH="$tmp/bin:$PATH" FAKE_DOCKER_LOG="$tmp/log" HUB_UPDATE_WAIT_SECONDS=2 HUB_UPDATE_POLL_SECONDS=1 \
    HUB_COMPOSE_FILE=/opt/pantry/docker-compose.hub.yml bash "$ROOT/deploy/hub-update.sh" >"$tmp/out" 2>&1
}

FAKE_HEALTH=healthy run || { echo "FAIL: healthy update failed" >&2; cat "$tmp/out" >&2; exit 1; }
grep -qx 'compose --env-file /dev/null -f /opt/pantry/docker-compose.hub.yml pull hub' "$tmp/log" \
  || { echo "FAIL: hub was not pulled" >&2; exit 1; }
grep -qx 'compose --env-file /dev/null -f /opt/pantry/docker-compose.hub.yml up -d hub' "$tmp/log" \
  || { echo "FAIL: hub was not recreated" >&2; exit 1; }
if grep -qi cloudflared "$tmp/log"; then echo "FAIL: cloudflared was touched" >&2; exit 1; fi

if FAKE_HEALTH=unhealthy run; then echo "FAIL: unhealthy hub reported success" >&2; exit 1; fi
if FAKE_HEALTH=starting run; then echo "FAIL: a hub that never turns healthy reported success" >&2; exit 1; fi
echo "hub_update_test ok"
