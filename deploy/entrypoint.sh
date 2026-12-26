#!/bin/sh
# Container entrypoint. Without LITESTREAM_REPLICA_URL it runs the server
# exactly as the image always has. With it, the database is restored from the
# replica when the file is missing, and the server runs under
# `litestream replicate`, which streams every commit to the replica.
#
# R2 credentials come from the same names the nightly backup uses:
# R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_ACCOUNT_ID. Litestream's own
# LITESTREAM_ACCESS_KEY_ID, LITESTREAM_SECRET_ACCESS_KEY and
# LITESTREAM_ENDPOINT take precedence when set.
#
# The generated config keeps 7 days of history: LITESTREAM_RETENTION (168h),
# LITESTREAM_SNAPSHOT_INTERVAL (24h) and LITESTREAM_VALIDATION_INTERVAL (12h).
set -eu

SERVER_BIN="${SERVER_BIN:-/usr/local/bin/stockbot-server}"
LITESTREAM_BIN="${LITESTREAM_BIN:-/usr/local/bin/litestream}"
DB_PATH="${DB_PATH:-/data/pantry.db}"

if [ -z "${LITESTREAM_REPLICA_URL:-}" ]; then
	exec "$SERVER_BIN" "$@"
fi

case "$LITESTREAM_REPLICA_URL" in
s3://*)
	if [ -z "${LITESTREAM_ACCESS_KEY_ID:-}" ] && [ -n "${R2_ACCESS_KEY_ID:-}" ]; then
		LITESTREAM_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
		LITESTREAM_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:-}"
		export LITESTREAM_ACCESS_KEY_ID LITESTREAM_SECRET_ACCESS_KEY
	fi
	if [ -z "${LITESTREAM_ENDPOINT:-}" ] && [ -n "${R2_ACCOUNT_ID:-}" ]; then
		LITESTREAM_ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
	fi
	;;
esac

CONFIG="${LITESTREAM_CONFIG:-${TMPDIR:-/tmp}/litestream.yml}"
if [ -z "${LITESTREAM_CONFIG:-}" ]; then
	{
		echo "dbs:"
		echo "  - path: $DB_PATH"
		echo "    replicas:"
		echo "      - url: $LITESTREAM_REPLICA_URL"
		if [ -n "${LITESTREAM_ENDPOINT:-}" ]; then
			echo "        endpoint: $LITESTREAM_ENDPOINT"
		fi
		echo "        retention: ${LITESTREAM_RETENTION:-168h}"
		echo "        snapshot-interval: ${LITESTREAM_SNAPSHOT_INTERVAL:-24h}"
		echo "        validation-interval: ${LITESTREAM_VALIDATION_INTERVAL:-12h}"
	} >"$CONFIG"
fi

"$LITESTREAM_BIN" restore -config "$CONFIG" -if-db-not-exists -if-replica-exists "$DB_PATH"
exec "$LITESTREAM_BIN" replicate -config "$CONFIG" -exec "$SERVER_BIN"
