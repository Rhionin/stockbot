#!/usr/bin/env bash
# Update the scan hub on the Pi: pull the image, recreate only the hub, wait
# for its healthcheck. Runs as a user in the docker group (no sudo) and writes
# nothing under /opt/pantry. pantry-cloudflared is never touched: it carries
# ssh.rhionin.com.
set -euo pipefail

COMPOSE_FILE=${HUB_COMPOSE_FILE:-/opt/pantry/docker-compose.hub.yml}
WAIT_SECONDS=${HUB_UPDATE_WAIT_SECONDS:-120}

compose() {
  docker compose --env-file /dev/null -f "$COMPOSE_FILE" "$@"
}

compose pull hub
compose up -d hub

deadline=$((SECONDS + WAIT_SECONDS))
while :; do
  status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' pantry-hub 2>/dev/null || echo missing)
  case "$status" in
    healthy)
      echo "hub-update: pantry-hub is healthy"
      exit 0
      ;;
    unhealthy)
      echo "The hub updated but reports unhealthy. Check that it is paired and the scanner is plugged in." >&2
      exit 1
      ;;
  esac
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "The hub did not become healthy within ${WAIT_SECONDS} seconds (status: $status)." >&2
    exit 1
  fi
  sleep "${HUB_UPDATE_POLL_SECONDS:-3}"
done
