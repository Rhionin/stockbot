#!/usr/bin/env bash
# Runs the real deploy/entrypoint.sh with the real server and the Litestream
# version the Dockerfile pins. With a file:// replica, rows written through the
# API survive deleting pantry.db. Without one, the server starts unchanged and
# no replica appears.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
SERVER_PID=""
cleanup() {
  [ -z "$SERVER_PID" ] || kill "$SERVER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

arg() { sed -n "s/^ARG $1=//p" "$ROOT/Dockerfile" | head -n1; }

case "$(uname -m)" in
  x86_64) arch=amd64; want=$(arg LITESTREAM_SHA256_AMD64) ;;
  aarch64 | arm64) arch=arm64; want=$(arg LITESTREAM_SHA256_ARM64) ;;
  *) echo "entrypoint_test: unsupported machine $(uname -m), skipping"; exit 0 ;;
esac
version=$(arg LITESTREAM_VERSION)
[ -n "$version" ] && [ -n "$want" ] || fail "Dockerfile does not pin Litestream"

cache="${LITESTREAM_CACHE:-${TMPDIR:-/tmp}/stockbot-litestream-$version-$arch}"
if [ ! -x "$cache/litestream" ]; then
  mkdir -p "$cache"
  curl -fsSL -o "$WORK/ls.tgz" "https://github.com/benbjohnson/litestream/releases/download/v$version/litestream-v$version-linux-$arch.tar.gz"
  echo "$want  $WORK/ls.tgz" | sha256sum -c - >/dev/null || fail "Litestream download does not match the pinned checksum"
  tar -xzf "$WORK/ls.tgz" -C "$cache" litestream
fi

(cd "$ROOT" && CGO_ENABLED=0 go build -o "$WORK/stockbot-server" ./cmd/server)

PORT=$((20000 + RANDOM % 20000))
BASE="http://127.0.0.1:$PORT"
DATA="$WORK/data"
mkdir -p "$DATA" "$WORK/setup"

# start_server runs the entrypoint with the extra env given as arguments.
start_server() {
  env ADDR="127.0.0.1:$PORT" DB_PATH="$DATA/pantry.db" SETUP_DIR="$WORK/setup" APP_BASE_URL="$BASE" \
    DISABLE_EXTERNAL_PRODUCT_LOOKUP=true SERVER_BIN="$WORK/stockbot-server" LITESTREAM_BIN="$cache/litestream" \
    TMPDIR="$WORK" "$@" sh "$ROOT/deploy/entrypoint.sh" >>"$WORK/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 150); do
    curl -fs "$BASE/health" >/dev/null 2>&1 && return 0
    kill -0 "$SERVER_PID" 2>/dev/null || { cat "$WORK/server.log" >&2; fail "server exited early"; }
    sleep 0.2
  done
  cat "$WORK/server.log" >&2
  fail "server did not become healthy"
}

stop_server() {
  kill -TERM "$SERVER_PID"
  wait "$SERVER_PID" 2>/dev/null || true
  SERVER_PID=""
}

sign_up() {
  local code headers
  code=$(sed -n 's/.*Stockbot setup code: \([0-9A-Z-]*\).*/\1/p' "$WORK/setup/code" | head -n1)
  [ -n "$code" ] || fail "no setup code was written"
  curl -fsS -o /dev/null -X POST "$BASE/setup" -H "Origin: $BASE" -H 'Content-Type: application/json' \
    -d "{\"setupCode\":\"$code\",\"name\":\"Test\",\"email\":\"t@stockbot.test\",\"password\":\"correct horse\"}"
  sign_in
}

sign_in() {
  local headers
  headers=$(curl -fsS -D - -o /dev/null -X POST "$BASE/api/auth/login" -H "Origin: $BASE" -H 'Content-Type: application/json' \
    -d '{"email":"t@stockbot.test","password":"correct horse"}')
  COOKIE=$(tr -d '\r' <<<"$headers" | sed -n 's/^[Ss]et-[Cc]ookie: \(__Host-stockbot_session=[^;]*\).*/\1/p' | head -n1)
  [ -n "$COOKIE" ] || fail "sign-up returned no session cookie"
}

api() { curl -fsS -H "Origin: $BASE" -H "Cookie: $COOKIE" -H 'Content-Type: application/json' "$@"; }

# Without a replica: the server runs and nothing is replicated.
start_server
sign_up
api -X POST "$BASE/api/products" -d '{"name":"Plain oats","category":"pantry"}' >/dev/null
stop_server
[ ! -e "$WORK/replica" ] || fail "a replica directory appeared without LITESTREAM_REPLICA_URL"
if grep -q -i litestream "$WORK/server.log"; then fail "Litestream ran without LITESTREAM_REPLICA_URL"; fi
[ ! -e "$WORK/litestream.yml" ] || fail "a Litestream config was written without LITESTREAM_REPLICA_URL"

# With a replica: rows come back after pantry.db is deleted.
rm -rf "$DATA" "$WORK/setup"; mkdir -p "$DATA" "$WORK/setup"
: >"$WORK/server.log"
start_server LITESTREAM_REPLICA_URL="file://$WORK/replica"
sign_up
api -X POST "$BASE/api/products" -d '{"name":"Replicated oats","category":"pantry"}' >/dev/null
api -X POST "$BASE/api/products" -d '{"name":"Replicated rice","category":"pantry"}' >/dev/null
sleep 3
stop_server
[ -d "$WORK/replica" ] || fail "no replica was written"

rm -f "$DATA"/pantry.db "$DATA"/pantry.db-wal "$DATA"/pantry.db-shm
start_server LITESTREAM_REPLICA_URL="file://$WORK/replica"
sign_in
listing=$(api "$BASE/api/products")
for name in "Replicated oats" "Replicated rice"; do
  grep -q "$name" <<<"$listing" || fail "$name did not come back after restore: $listing"
done
# The generated config pins explicit retention, snapshot and validation
# intervals, and an env var overrides each one.
cfg="$WORK/litestream.yml"
for want in "retention: 168h" "snapshot-interval: 24h" "validation-interval: 12h"; do
  grep -q "$want" "$cfg" || fail "litestream.yml lacks '$want': $(cat "$cfg")"
done
stop_server
rm -f "$cfg"
start_server LITESTREAM_REPLICA_URL="file://$WORK/replica" LITESTREAM_RETENTION=72h LITESTREAM_SNAPSHOT_INTERVAL=6h LITESTREAM_VALIDATION_INTERVAL=1h
for want in "retention: 72h" "snapshot-interval: 6h" "validation-interval: 1h"; do
  grep -q "$want" "$cfg" || fail "override missing '$want': $(cat "$cfg")"
done
echo "entrypoint_test ok"
