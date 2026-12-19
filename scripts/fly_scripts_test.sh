#!/usr/bin/env bash
# Tests for the Fly and Cloudflare CI scripts, run against fake flyctl and curl
# programs on PATH: scripts/fly-deploy.sh, scripts/install-ci-tool.sh and
# scripts/preflight-fly-cloudflare.sh.
#
# Run: bash scripts/fly_scripts_test.sh

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bin="$tmp/bin"
mkdir -p "$bin"

cat > "$bin/flyctl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_LOG/flyctl.log"
case "$1" in
  apps) [ "${FLY_APPS_EXIT:-0}" = 0 ] || echo "Error: unauthorized for ${FLY_API_TOKEN}" >&2; exit "${FLY_APPS_EXIT:-0}" ;;
  orgs) [ "${FLY_ORGS_EXIT:-0}" = 0 ] || echo "Error: orgs refused" >&2; exit "${FLY_ORGS_EXIT:-0}" ;;
  deploy) exit "${FLY_DEPLOY_EXIT:-0}" ;;
esac
EOF

# Answers by URL. A request that does not carry the token in its stdin
# config gets Cloudflare's 401, so a script that forgets to send it fails.
cat > "$bin/curl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_LOG/curl.log"
config=""
case " $* " in
  *" --config - "*) config="$(cat)" ;;
esac
out=""
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    http*) url="$1" ;;
  esac
  shift
done
if [ -n "$out" ]; then
  cp "$FAKE_DOWNLOAD" "$out"
  exit 0
fi
case "$config" in
  *"Authorization: Bearer ${CF_EXPECT_TOKEN}"*) ;;
  *) echo '{"success":false,"errors":[{"message":"Invalid API Token"}]}'; exit 0 ;;
esac
case "$url" in
  */user/tokens/verify) echo "${CF_VERIFY}" ;;
  */zones\?name=rhionin.com) echo "${CF_ZONE}" ;;
  */zones/*/dns_records*) echo "${CF_DNS}" ;;
  *) echo '{"success":false,"errors":[{"message":"unexpected url"}]}' ;;
esac
EOF
chmod +x "$bin/flyctl" "$bin/curl"

new_log() {
  FAKE_LOG="$tmp/log-$1"
  rm -rf "$FAKE_LOG"
  mkdir -p "$FAKE_LOG"
  export FAKE_LOG
}

# Runs a script with the fakes first on PATH; prints stdout and stderr together.
run() {
  PATH="$bin:$PATH" "$@" 2>&1
}

good_sha=0123456789abcdef0123456789abcdef01234567

# --- fly-deploy.sh ---------------------------------------------------------

new_log deploy-ok
out=$(FLY_API_TOKEN=test-token run bash "$ROOT/scripts/fly-deploy.sh" "$good_sha") || fail "deploy with a valid sha failed: $out"
grep -qxF "deploy --config fly.toml --image ghcr.io/rhionin/pantry:${good_sha} --ha=false" "$FAKE_LOG/flyctl.log" \
  || fail "flyctl was not asked to deploy the image for the sha: $(cat "$FAKE_LOG/flyctl.log")"
grep -qxF "Fly deploy finished for ${good_sha}" <<<"$out" || fail "missing the finished line: $out"

for bad in "" abc123 "${good_sha^^}" "${good_sha}0" '--app evil' 'master' "\$(touch $tmp/pwned)" "${good_sha:0:39}g"; do
  new_log deploy-bad
  if out=$(FLY_API_TOKEN=test-token run bash "$ROOT/scripts/fly-deploy.sh" "$bad"); then
    fail "deploy accepted the bad sha '${bad}'"
  fi
  [ ! -e "$FAKE_LOG/flyctl.log" ] || fail "flyctl ran for the bad sha '${bad}'"
  if grep -q 'finished' <<<"$out"; then fail "a bad sha printed the finished line"; fi
done
[ ! -e "$tmp/pwned" ] || fail "a sha argument was executed"

new_log deploy-fails
if out=$(FLY_API_TOKEN=test-token FLY_DEPLOY_EXIT=1 run bash "$ROOT/scripts/fly-deploy.sh" "$good_sha"); then
  fail "a failed flyctl deploy passed"
fi
if grep -q 'Fly deploy finished' <<<"$out"; then fail "a failed deploy still logged the finished line"; fi

new_log deploy-no-token
if out=$(FLY_API_TOKEN='' run bash "$ROOT/scripts/fly-deploy.sh" "$good_sha"); then
  fail "a deploy without FLY_API_TOKEN passed"
fi
grep -q 'FLY_API_TOKEN is empty' <<<"$out" || fail "unclear missing-token message: $out"
[ ! -e "$FAKE_LOG/flyctl.log" ] || fail "flyctl ran without a token"

# --- install-ci-tool.sh ----------------------------------------------------

make_download() {
  local name="$1" dir="$tmp/archive-$1"
  mkdir -p "$dir"
  printf '#!/bin/sh\necho fake %s\n' "$name" > "$dir/$name"
  chmod +x "$dir/$name"
  tar -czf "$tmp/$name.tar.gz" -C "$dir" "$name"
  export FAKE_DOWNLOAD="$tmp/$name.tar.gz"
}

for tool in flyctl tofu; do
  make_download "$tool"
  new_log "install-bad-$tool"
  dest="$tmp/install-bad-$tool"
  if out=$(INSTALL_DIR="$dest" GITHUB_PATH="$tmp/path-bad-$tool" run bash "$ROOT/scripts/install-ci-tool.sh" "$tool"); then
    fail "${tool}: a download that does not match the pinned checksum was installed"
  fi
  grep -q 'pinned checksum' <<<"$out" || fail "${tool}: unclear checksum failure: $out"
  [ ! -e "$dest/$tool" ] || fail "${tool}: installed after a checksum mismatch"
  [ ! -e "$tmp/path-bad-$tool" ] || fail "${tool}: added to PATH after a checksum mismatch"

  # The same script with the pin set to this archive's hash installs it, so the
  # failure above is the checksum and nothing else.
  sum=$(sha256sum "$FAKE_DOWNLOAD" | cut -d' ' -f1)
  upper=$(printf '%s' "$tool" | tr '[:lower:]' '[:upper:]')
  sed "s/^${upper}_SHA256=.*/${upper}_SHA256=${sum}/" "$ROOT/scripts/install-ci-tool.sh" > "$tmp/install-pinned.sh"
  dest="$tmp/install-ok-$tool"
  new_log "install-ok-$tool"
  out=$(INSTALL_DIR="$dest" GITHUB_PATH="$tmp/path-ok-$tool" run bash "$tmp/install-pinned.sh" "$tool") \
    || fail "${tool}: a matching download was refused: $out"
  [ -x "$dest/$tool" ] || fail "${tool}: not installed"
  grep -qxF "$dest" "$tmp/path-ok-$tool" || fail "${tool}: install directory not added to PATH"
done

if run bash "$ROOT/scripts/install-ci-tool.sh" terraform >/dev/null; then
  fail "install-ci-tool.sh accepted a tool it does not pin"
fi

# --- preflight-fly-cloudflare.sh -------------------------------------------

cf_token="cf-secret-token-123"
fly_token="fly-secret-token-456"
zone_id=0123456789abcdef0123456789abcdef
export CF_EXPECT_TOKEN="$cf_token"
ok_verify='{"success":true,"result":{"status":"active"}}'
ok_zone="{\"success\":true,\"result\":[{\"id\":\"${zone_id}\",\"name\":\"rhionin.com\"}]}"
ok_dns='{"success":true,"result":[]}'

preflight() {
  # Each case overrides one fixture; everything else would pass.
  CF_VERIFY="${CF_VERIFY:-$ok_verify}" CF_ZONE="${CF_ZONE:-$ok_zone}" CF_DNS="${CF_DNS:-$ok_dns}" \
    FLY_API_TOKEN="${FLY_API_TOKEN-$fly_token}" CLOUDFLARE_DNS_API_TOKEN="${CLOUDFLARE_DNS_API_TOKEN-$cf_token}" \
    run bash "$ROOT/scripts/preflight-fly-cloudflare.sh"
}

expect_pass() {
  local name="$1" out
  new_log "pf-$name"
  out=$(preflight) || fail "preflight ${name}: failed: $out"
  grep -qxF 'preflight ok: fly, cloudflare-dns' <<<"$out" || fail "preflight ${name}: missing the ok line: $out"
  [[ "$out" != *"$cf_token"* && "$out" != *"$fly_token"* ]] || fail "preflight ${name}: a token was printed"
  if grep -qF -e "$cf_token" -e "$fly_token" "$FAKE_LOG"/*.log; then
    fail "preflight ${name}: a token was passed on a command line"
  fi
}

expect_fail() {
  local name="$1" want="$2" out
  new_log "pf-$name"
  if out=$(preflight); then
    fail "preflight ${name}: passed but should fail"
  fi
  grep -q -- "$want" <<<"$out" || fail "preflight ${name}: expected '${want}' in: $out"
  if grep -q 'preflight ok' <<<"$out"; then fail "preflight ${name}: printed the ok line"; fi
  [[ "$out" != *"$cf_token"* && "$out" != *"$fly_token"* ]] || fail "preflight ${name}: a token was printed"
}

expect_pass all-good
FLY_APPS_EXIT=1 expect_pass fly-falls-back-to-orgs

record_id=fedcba9876543210fedcba9876543210
new_log pf-record-id
out=$(CF_DNS="{\"success\":true,\"result\":[{\"id\":\"${record_id}\",\"type\":\"CNAME\",\"name\":\"stockbot.rhionin.com\",\"content\":\"9e158cce-4d31-4881-82f3-d905af6164e7.cfargotunnel.com\"}]}" preflight) || fail "preflight record-id: failed: $out"
grep -qxF "CLOUDFLARE_STOCKBOT_RECORD_ID=${record_id}" <<<"$out" || fail "preflight record-id: the record id was not printed: $out"
grep -q 'dns_records?name=stockbot.rhionin.com' "$FAKE_LOG/curl.log" || fail "preflight record-id: did not look up the stockbot record"
new_log pf-no-record
out=$(preflight) || fail "preflight no-record: failed: $out"
if grep -q 'CLOUDFLARE_STOCKBOT_RECORD_ID=' <<<"$out"; then fail "preflight no-record: printed an id with no record: $out"; fi

FLY_API_TOKEN='' expect_fail empty-fly-secret 'FLY_API_TOKEN is empty'
[ ! -e "$FAKE_LOG/curl.log" ] || fail "an empty Fly secret still called Cloudflare"
CLOUDFLARE_DNS_API_TOKEN='' expect_fail empty-cloudflare-secret 'CLOUDFLARE_DNS_API_TOKEN is empty'
[ ! -e "$FAKE_LOG/flyctl.log" ] || fail "an empty Cloudflare secret still called Fly"
FLY_API_TOKEN='' CLOUDFLARE_DNS_API_TOKEN='' expect_fail both-empty 'FLY_API_TOKEN is empty'

FLY_APPS_EXIT=1 FLY_ORGS_EXIT=1 expect_fail fly-rejects-token 'FLY_API_TOKEN was rejected'
new_log pf-fly-detail
out=$(FLY_APPS_EXIT=1 FLY_ORGS_EXIT=1 CF_DNS="{\"success\":true,\"result\":[{\"id\":\"${record_id}\",\"type\":\"CNAME\",\"name\":\"stockbot.rhionin.com\",\"content\":\"x.cfargotunnel.com\"}]}" preflight) && fail "preflight fly-detail: passed with a refused Fly token"
grep -q 'Error: unauthorized for \[token\]' <<<"$out" || fail "preflight fly-detail: flyctl's error is not shown, scrubbed: $out"
grep -q 'Error: orgs refused' <<<"$out" || fail "preflight fly-detail: the orgs error is not shown: $out"
grep -qxF "CLOUDFLARE_STOCKBOT_RECORD_ID=${record_id}" <<<"$out" || fail "preflight fly-detail: a Fly failure hid the record id: $out"
CF_VERIFY='{"success":true,"result":{"status":"disabled"}}' expect_fail inactive-token 'not an active token'
CF_VERIFY='{"success":false,"errors":[{"message":"Invalid API Token"}]}' expect_fail rejected-token 'Invalid API Token'
CF_EXPECT_TOKEN=some-other-token expect_fail token-not-sent 'not an active token'
CF_ZONE='{"success":true,"result":[]}' expect_fail zone-missing 'cannot read the rhionin.com zone'
CF_ZONE='{"success":true,"result":[{"id":"0123456789abcdef0123456789abcdef","name":"other.example"}]}' \
  expect_fail wrong-zone 'cannot read the rhionin.com zone'
CF_DNS='{"success":false,"errors":[{"message":"Authentication error"}]}' expect_fail dns-not-listable 'cannot list DNS records'

echo "fly_scripts_test ok"
