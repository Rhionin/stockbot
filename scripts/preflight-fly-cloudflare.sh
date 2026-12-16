#!/usr/bin/env bash
# Check that the Fly and Cloudflare repo secrets work before the cutover, with
# read-only calls: the Cloudflare token's own status, the rhionin.com zone, its
# stockbot DNS record, then a Fly listing. Prints a line per check and ends with
# "preflight ok: fly, cloudflare-dns".
#
# Needs FLY_API_TOKEN and CLOUDFLARE_DNS_API_TOKEN in the environment, flyctl,
# curl and jq on PATH. The tokens are never printed: trace output stays off and
# the Cloudflare token goes to curl on stdin, not on its command line.

set -euo pipefail
set +x

zone_name="rhionin.com"
api="https://api.cloudflare.com/client/v4"

missing=0
for name in FLY_API_TOKEN CLOUDFLARE_DNS_API_TOKEN; do
  if [ -z "${!name:-}" ]; then
    echo "::error::The repo secret ${name} is empty or not set. Add it under Settings, Secrets and variables, Actions."
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  exit 1
fi

fail() {
  echo "::error::$*" >&2
  exit 1
}

# Prints the JSON body of a GET against the Cloudflare API.
cf_get() {
  printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_DNS_API_TOKEN" |
    curl --proto '=https' --tlsv1.2 --silent --show-error --max-time 30 --config - "${api}$1"
}

# Prints Cloudflare's own error messages from a response, never the request.
cf_errors() {
  printf '%s' "$1" | jq -r '[.errors[]?.message] | join("; ")' 2>/dev/null || true
}

body="$(cf_get /user/tokens/verify)" || fail "Could not reach the Cloudflare API."
if ! printf '%s' "$body" | jq -e '.success == true and .result.status == "active"' >/dev/null 2>&1; then
  fail "CLOUDFLARE_DNS_API_TOKEN is not an active token ($(cf_errors "$body")). Create a new token and update the repo secret."
fi
echo "cloudflare-dns: the token is active"

body="$(cf_get "/zones?name=${zone_name}")" || fail "Could not reach the Cloudflare API."
zone_id="$(printf '%s' "$body" | jq -r --arg name "$zone_name" \
  'if .success == true and (.result | length) == 1 and .result[0].name == $name then .result[0].id else empty end' 2>/dev/null || true)"
if ! [[ "$zone_id" =~ ^[0-9a-f]{32}$ ]]; then
  fail "The token cannot read the ${zone_name} zone ($(cf_errors "$body")). It needs Zone Read on that zone."
fi
echo "cloudflare-dns: the ${zone_name} zone is readable"

record_name="stockbot.${zone_name}"
body="$(cf_get "/zones/${zone_id}/dns_records?name=${record_name}")" || fail "Could not reach the Cloudflare API."
if ! printf '%s' "$body" | jq -e '.success == true' >/dev/null 2>&1; then
  fail "The token cannot list DNS records for ${zone_name} ($(cf_errors "$body")). It needs Zone DNS Edit on that zone."
fi
echo "cloudflare-dns: DNS records are listable"
# Record ids are not secret; printing it saves a trip to the Cloudflare API.
record="$(printf '%s' "$body" | jq -r '[.result[]? | select(.type == "CNAME")] | if length == 1 then "\(.[0].id) \(.[0].content)" else empty end' 2>/dev/null || true)"
if [ -n "$record" ]; then
  echo "cloudflare-dns: ${record_name} is a CNAME to ${record#* }"
  echo "CLOUDFLARE_STOCKBOT_RECORD_ID=${record%% *}"
else
  echo "::warning::No single CNAME record named ${record_name}; CLOUDFLARE_STOCKBOT_RECORD_ID is not shown."
fi

# Fly runs last, so a Fly problem still shows the Cloudflare record id above.
# flyctl's own error is shown, with the token scrubbed in case it echoes it.
fly_err=""
if flyctl apps list >/dev/null 2>"${RUNNER_TEMP:-/tmp}/fly-apps.err"; then
  echo "fly: the token can list apps"
elif flyctl orgs list >/dev/null 2>"${RUNNER_TEMP:-/tmp}/fly-orgs.err"; then
  echo "fly: the token can list orgs"
else
  for f in fly-apps fly-orgs; do
    line="$(tail -n 3 "${RUNNER_TEMP:-/tmp}/${f}.err" 2>/dev/null | tr '\n' ' ')"
    fly_err+="${f#fly-} list: ${line//"$FLY_API_TOKEN"/[token]} "
  done
  fail "FLY_API_TOKEN was rejected by Fly.io. flyctl said: ${fly_err}"
fi

echo "preflight ok: fly, cloudflare-dns"
