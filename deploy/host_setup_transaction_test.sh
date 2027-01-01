#!/usr/bin/env bash
# Stub fault suite and byte invariance for #152 host setup transaction.

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
UPDATE="$ROOT/deploy/systemd/pantry-update.sh"
BASE_SHA="${HOST_SETUP_BASE_SHA:-3d265d5ce4f6ea7aa3c470b1cc3c5d610a6010f2}"
TEST_REV=0123456789abcdef0123456789abcdef01234567
TEST_OTHER_REV=fedcba9876543210fedcba9876543210fedcba98

TEST_CASES=()

run_case() {
  local name="$1"
  shift
  TEST_CASES+=("$name")
  "$@" || fail "case failed: ${name}"
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# shellcheck disable=SC2317,SC2329
pantry_harness_trace_overrides() {
  if [[ -n "${PANTRY_HARNESS_ENTRY_TRACE:-}" ]]; then
    host_entry_trace() { printf '%s\n' "$1" >>"$PANTRY_HARNESS_ENTRY_TRACE"; }
  fi
  if [[ -n "${PANTRY_HARNESS_TRACE:-}" ]] || [[ -n "${PANTRY_HARNESS_INTERRUPT_AT:-}" ]]; then
    host_txn_test_hook() {
      local point="$1"
      [[ -n "${PANTRY_HARNESS_TRACE:-}" ]] && printf '%s\n' "$point" >>"$PANTRY_HARNESS_TRACE"
      [[ "${PANTRY_HARNESS_INTERRUPT_AT:-}" == "$point" ]] && exit 42
      return 0
    }
  fi
}

# shellcheck disable=SC2317,SC2329
pantry_harness_apply_fail_override() {
  [[ -n "${PANTRY_HARNESS_APPLY_FAIL_ID:-}" ]] || return 0
  host_apply_transaction() {
    local snap="$1" id dest src man mode
    man="$snap/manifest"
    host_txn_test_hook replace-start || return 1
    for id in 1 2 3 4; do
      host_txn_test_hook "replace-${id}" || return 1
      [[ "${PANTRY_HARNESS_APPLY_FAIL_ID}" == "$id" ]] && return 1
      dest=$(host_txn_target_dest "$id") || return 1
      src="$snap/files/$id"
      mode=$(host_manifest_target_mode "$man" "$id") || return 1
      if [[ -f "$dest" ]] && [[ -f "$src" ]] \
        && cmp -s "$src" "$dest" \
        && [[ "$(host_file_mode_octal "$dest")" == "$mode" ]]; then
        continue
      fi
      host_txn_install_file "$src" "$dest" "$mode" || return 1
    done
    host_txn_test_hook replace-done || return 1
    return 0
  }
}

run_sourced_pantry_main() {
  # shellcheck disable=SC2016
  bash -c "$(declare -f pantry_harness_trace_overrides pantry_harness_apply_fail_override)
    set -euo pipefail
    source \"\$1\"
    pantry_harness_trace_overrides
    pantry_harness_apply_fail_override
    pantry_update_main
  " _ "$UPDATE"
}

bash -n "$UPDATE"
bash -n "$0"

PROTECTED=(
  deploy/publish-mode.sh
  deploy/runtime-setup.sh
  deploy/vapid-env.sh
  deploy/systemd/pantry-backup.sh
  deploy/systemd/pantry-update.service
  deploy/systemd/pantry-update.timer
  deploy/systemd/pantry-update.path
  deploy/systemd/pantry-backup.service
  deploy/systemd/pantry-backup.timer
)

# Pins live on master forever: path|git-mode|git-blob. Update when pantry-backup.sh
# changes on purpose; do not tie pins to a feature-branch-only commit.
PROTECTED_PINNED=(
  'deploy/systemd/pantry-backup.sh|100755|7d559e713cdb3765151979aceecf61ac7e91001c'
)

protected_pin_lookup() {
  local want=$1 line p mode blob
  for line in "${PROTECTED_PINNED[@]}"; do
    IFS='|' read -r p mode blob <<<"$line"
    if [[ "$p" == "$want" ]]; then
      printf '%s|%s' "$mode" "$blob"
      return 0
    fi
  done
  return 1
}

protected_assert_pinned_bytes() {
  local path=$1 spec mode blob actual_blob index_mode
  spec=$(protected_pin_lookup "$path") || fail "pinned path missing spec: $path"
  mode=${spec%%|*}
  blob=${spec#*|}
  actual_blob=$(git -C "$ROOT" hash-object "$ROOT/$path")
  [[ "$actual_blob" == "$blob" ]] \
    || fail "pinned blob mismatch on $path (want $blob, got $actual_blob)"
  index_mode=$(git -C "$ROOT" ls-files -s "$path" | awk '{print $1}')
  [[ -n "$index_mode" ]] || index_mode=$(stat -c '%a' "$ROOT/$path" 2>/dev/null || true)
  [[ "$index_mode" == "$mode" ]] \
    || fail "pinned git mode mismatch on $path (want $mode, got ${index_mode:-<empty>})"
}

if ! git -C "$ROOT" cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then
  fail "frozen base ${BASE_SHA} is not available in this checkout"
fi

for path in "${PROTECTED[@]}"; do
  [[ -f "$ROOT/$path" ]] || fail "missing protected path $path"
  if protected_pin_lookup "$path" >/dev/null; then
    protected_assert_pinned_bytes "$path"
    continue
  fi
  if ! git -C "$ROOT" cat-file -e "${BASE_SHA}:${path}" 2>/dev/null; then
    fail "protected path $path missing at base ${BASE_SHA}"
  fi
  if ! git -C "$ROOT" diff --quiet "${BASE_SHA}" -- "$path"; then
    fail "byte or mode change in protected path $path vs base ${BASE_SHA}"
  fi
done

HOST_SETUP_ALLOWED_CHANGED=(
  cmd/server/public_compose_test.go
  # The Go updater ships in the host bundle and is built by the Dockerfile (#865).
  Dockerfile
  deploy/build-host-bundle.sh
  cmd/pantry-update/main.go
  internal/update/cli.go
  internal/update/cli_test.go
  internal/update/status.go
  internal/update/wrapper_contract_test.go
  internal/update/rejected.go
  internal/update/rejected_test.go
  internal/update/rejected_contract_test.go
  internal/update/compose.go
  internal/update/compose_test.go
  deploy/systemd/pantry-update.sh
  deploy/systemd/pantry-backup.sh
  deploy/backup/pantry-backup_test.sh
  deploy/host_setup_transaction_test.sh
  deploy/pantry_update_test.sh
  deploy/backup/README.md
  deploy/README.md
  deploy/.env.example
  deploy/check-publish-modes.sh
  deploy/docker-compose.tunnel.yml
  .github/workflows/ci.yml

  # Fly.io move (#952): hosting mode, Litestream entrypoint, hub compose, runbook.
  .dockerignore
  cmd/server/main.go
  deploy/docker-compose.hub.yml
  deploy/entrypoint.sh
  deploy/entrypoint_test.sh
  deploy/hub_compose_test.sh
  deploy/hub_update_test.sh
  deploy/hub-update.sh
  internal/hub/edge_test.go
  docs/design/api-contract.md
  docs/ops/fly-cutover.md
  fly.toml
  frontend/src/api/hostedContract.test.ts
  internal/clientmsg/message.go
  internal/hub/cli.go
  internal/scanlistener/lines.go
  internal/scanlistener/lines_test.go
  internal/server/hosted_contract_test.go
  internal/server/hosting.go
  internal/server/hosting_test.go
  internal/server/server.go
  scripts/ci_areas.py
  scripts/ci_areas_test.py
  shared/contract.ts
  .github/workflows/firmware-rust.yml
  scripts/check_workflow_path_filters.py
  scripts/check_workflow_path_filters_test.py
  scripts/firmware_pio_artifacts.py
  scripts/firmware_pio_artifacts_test.py
  scripts/firmware_rust_esp_ci.sh
  scripts/firmware_rust_esp_ci_test.sh
  scripts/testdata/firmware_pio/bootloader_dio_80m_8mb.bin
  scripts/testdata/firmware_pio/bootloader_dout_20m_1mb.bin
  scripts/testdata/firmware_pio/bootloader_qio_40m_4mb.bin
  scripts/testdata/firmware_pio/bootloader_qout_26m_2mb.bin
  scripts/testdata/firmware_pio/partitions_8mb.bin
  scripts/testdata/firmware_pio/partitions_mismatch.bin
  scripts/testdata/firmware_rust_esp/pins_valid.env
  scripts/testdata/firmware_rust_esp/sdkconfig_ok
  scripts/testdata/firmware_rust_esp/sdkconfig_relative_partition
  scripts/test-coverage.sh
  scripts/test-coverage_test.sh

  # Fly nightly backup and Litestream retention (#1210).
  cmd/server/README.md
  cmd/server/nightly.go
  cmd/server/nightly_test.go
  docs/environment.md
  internal/archcheck/baseline.json
  internal/backup/manifest.go
  internal/config/keys.go
  internal/nightly/nightly.go
  internal/nightly/nightly_test.go
  internal/server/api_routes.go
  internal/server/handler_telemetry_test.go
  internal/telemetry/backup.go
  internal/telemetry/registry.go

  # Audit fixes: watch-worker state writes, restore drill, Fly scan listener and stop timing (#1317, #1316, #1301, #1299).
  cmd/server/fly_stop_test.go
  cmd/server/scan_listener_startup_test.go
  deploy/backup/restore-drill.sh
  deploy/backup/restore-drill_test.sh
  deploy/watch-worker/src/watch.ts
  deploy/watch-worker/test/index.spec.ts
)

host_setup_path_in_allowlist() {
  local path="$1" a
  for a in "${HOST_SETUP_ALLOWED_CHANGED[@]}"; do
    [[ "$path" == "$a" ]] && return 0
  done
  return 1
}

host_setup_pr_allowlist_gate() {
  local gate_root="${1:-$ROOT}"

  if [[ "${HOST_SETUP_ALLOWLIST_CHECK:-1}" == 0 ]]; then
    return 0
  fi

  local pr_base changed touched_setup=0
  pr_base=$(git -C "$gate_root" merge-base HEAD origin/master 2>/dev/null \
    || git -C "$gate_root" merge-base HEAD master 2>/dev/null \
    || true)
  if [[ -n "$pr_base" ]]; then
    changed=$(git -C "$gate_root" diff --name-only "$pr_base"..HEAD 2>/dev/null || true)
  else
    changed=$(git -C "$gate_root" diff --name-only "${BASE_SHA}"..HEAD 2>/dev/null || true)
  fi
  [[ -n "$changed" ]] || return 0

  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    case "$f" in
      deploy/host_setup_transaction_test.sh) ;;
      deploy/*|cmd/server/public_compose_test.go)
        if host_setup_path_in_allowlist "$f"; then touched_setup=1; fi
        ;;
    esac
  done <<<"$changed"

  if [[ "$touched_setup" -eq 0 ]]; then
    echo 'skipped: no host-setup paths changed'
    return 0
  fi

  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    host_setup_path_in_allowlist "$f" \
      || fail "unexpected changed file in PR: $f"
  done <<<"$changed"
}

host_setup_pr_allowlist_gate "$ROOT"

make_bin() {
  local bin="$1" analyze_fail="${2:-0}"
  mkdir -p "$bin"
  cat > "$bin/systemd-analyze" << EOF
#!/usr/bin/env bash
if [[ "\$1" == verify* ]] || [[ "\$*" == *verify* ]]; then
  if [[ -n "\${STUB_SYSTEMD_ANALYZE_COUNT_FILE:-}" ]]; then
    n=0
    [[ -f "\$STUB_SYSTEMD_ANALYZE_COUNT_FILE" ]] && n=\$(<"\$STUB_SYSTEMD_ANALYZE_COUNT_FILE")
    n=\$((n + 1))
    printf '%s' "\$n" >"\$STUB_SYSTEMD_ANALYZE_COUNT_FILE"
  fi
  [[ "$analyze_fail" -eq 1 ]] && exit 1
fi
exit 0
EOF
  chmod +x "$bin/systemd-analyze"
  cat > "$bin/docker" << 'EOF'
#!/usr/bin/env bash
if [[ "$1" == compose ]]; then
  joined="$*"
  if [[ "$joined" == *" ps "* ]]; then
    svc=${*: -1}
    if [[ "$svc" == pantry ]]; then
      printf '%s\n' "${STUB_COMPOSE_CID:-cid-pantry}"
    fi
    exit 0
  fi
  exit 0
fi
if [[ "$1" == cp && "$2" == *host-bundle* ]]; then
  src=${STUB_HOST_BUNDLE_CP:-}
  dest=$3
  if [[ -n "$src" && -d "$src" ]]; then
    mkdir -p "$dest"
    cp -a "$src/." "$dest/"
    exit 0
  fi
fi
if [[ "$1" == inspect || ( "$1" == image && "$2" == inspect ) ]]; then
  if [[ "$*" == *org.opencontainers.image.revision* ]]; then
    printf '%s\n' "${STUB_IMAGE_REVISION:-0123456789abcdef0123456789abcdef01234567}"
    exit 0
  fi
  if [[ "$*" == *RepoDigests* ]]; then
    printf '%s\n' "${STUB_REPO_DIGEST_LINE:-ghcr.io/rhionin/pantry@sha256:deadbeef}"
    exit 0
  fi
  if [[ "$*" == *'.State.Running'* ]]; then
    printf 'true %s\n' "${STUB_RUNNING_IMAGE_ID:-sha256:runpantry}"
    exit 0
  fi
  if [[ "${*: -2:1}" == pantry || "$*" == *' pantry '* ]]; then
    printf 'cid-pantry\n'
    exit 0
  fi
  if [[ "$*" == *'.Id'* ]]; then
    printf '%s\n' "${STUB_IMAGE_ID:-sha256:pullpantry}"
    exit 0
  fi
fi
if [[ "$1" == inspect ]]; then
  if [[ "$*" == *RepoDigests* ]]; then
    printf '%s\n' "${STUB_REPO_DIGEST_LINE:-ghcr.io/rhionin/pantry@sha256:deadbeef}"
    exit 0
  fi
  if [[ "$*" == *'.State.Running'* ]]; then
    printf 'true %s\n' "${STUB_RUNNING_IMAGE_ID:-sha256:runpantry}"
    exit 0
  fi
fi
exit 0
EOF
  cat > "$bin/curl" << 'EOF'
#!/usr/bin/env bash
url=""
for arg in "$@"; do
  case "$arg" in
    http://*|https://*) url=$arg ;;
  esac
done
if [[ "$url" == *api.github.com/repos/Rhionin/stockbot/compare/* ]]; then
  if [[ -n "${STUB_GITHUB_COMPARE_COUNT_FILE:-}" ]]; then
    n=0
    [[ -f "$STUB_GITHUB_COMPARE_COUNT_FILE" ]] && n=$(<"$STUB_GITHUB_COMPARE_COUNT_FILE")
    n=$((n + 1))
    printf '%s' "$n" >"$STUB_GITHUB_COMPARE_COUNT_FILE"
  fi
  case "${PANTRY_HARNESS_GITHUB_COMPARE_STATUS:-${STUB_GITHUB_COMPARE_STATUS:-ahead}}" in
    unreachable) exit 22 ;;
    diverged)
      printf '{"status":"diverged","files":[{"filename":"x","status":"modified"}]}'
      exit 0
      ;;
    identical)
      printf '{"status":"identical","ahead_by":0,"behind_by":0,"files":[]}'
      exit 0
      ;;
    *)
      printf '{"status":"ahead","ahead_by":1,"behind_by":0,"files":[]}'
      exit 0
      ;;
  esac
fi
if [[ "$*" == *"/health"* ]]; then
  printf '{"status":"ok"}'
elif [[ "$*" == *"/api/build"* ]]; then
  printf '{"commit":"0123456789abcdef0123456789abcdef01234567"}'
fi
exit 0
EOF
  cat > "$bin/flock" << 'EOF'
#!/usr/bin/env bash
exit 0
EOF
  cat > "$bin/mv" << 'EOF'
#!/usr/bin/env bash
if [[ -n "${PANTRY_HARNESS_MV_FAIL_DEST:-}" ]]; then
  dest=${!#}
  if [[ "$dest" == *"$PANTRY_HARNESS_MV_FAIL_DEST"* ]] \
    || [[ "$(basename "$dest")" == "$PANTRY_HARNESS_MV_FAIL_DEST" ]]; then
    echo "stub mv: refusing to install ${dest}" >&2
    exit 1
  fi
fi
if [[ -n "${PANTRY_HARNESS_MV_HOLD:-}" ]]; then
  hold=0
  for arg in "$@"; do
    if [[ "$arg" == *"$PANTRY_HARNESS_MV_HOLD"* ]] \
      || [[ "$(basename "$arg")" == "$PANTRY_HARNESS_MV_HOLD" ]]; then
      hold=1
      break
    fi
  done
  if [[ "$hold" -eq 1 ]]; then
    [[ -n "${PANTRY_HARNESS_REPLACE_BOUNDARY_MARKER:-}" ]] \
      && touch "$PANTRY_HARNESS_REPLACE_BOUNDARY_MARKER"
    while kill -0 "$$" 2>/dev/null; do
      sleep 0.05
    done
  fi
fi
if [[ -n "${PANTRY_HARNESS_CONTROL_MV_FAIL:-}" ]]; then
  dest=${!#}
  if [[ "$dest" == *host-setup-state/control ]]; then
    echo "stub mv: control publish refused" >&2
    exit 1
  fi
fi
exec /bin/mv "$@"
EOF
  cat > "$bin/cp" << 'EOF'
#!/usr/bin/env bash
if [[ -n "${PANTRY_HARNESS_CP_FAIL:-}" ]]; then
  for arg in "$@"; do
    base=$(basename "$arg")
    base=${base%%.host-txn-v1.*}
    if [[ "$base" == "$PANTRY_HARNESS_CP_FAIL" ]]; then
      echo "stub cp: refusing to copy ${arg}" >&2
      exit 1
    fi
  done
fi
exec /bin/cp "$@"
EOF
  cat > "$bin/chmod" << 'EOF'
#!/usr/bin/env bash
if [[ -n "${PANTRY_HARNESS_CHMOD_FAIL:-}" ]]; then
  for arg in "$@"; do
    base=$(basename "$arg")
    base=${base%%.host-txn-v1.*}
    if [[ "$base" == "$PANTRY_HARNESS_CHMOD_FAIL" ]]; then
      echo "stub chmod: refusing ${arg}" >&2
      exit 1
    fi
  done
fi
exec /bin/chmod "$@"
EOF
  chmod +x "$bin"/*
}

make_bin_deploy_stubs() {
  local bin="$1"
  mkdir -p "$bin"
  cat > "$bin/docker" << 'EOF'
#!/usr/bin/env bash
tsv_col() {
  local key="$1" col="$2" svc ref run_id run_dig pull_id pull_dig revision run_revision
  while IFS=$'\t' read -r svc ref run_id run_dig pull_id pull_dig revision run_revision || [[ -n "$svc" ]]; do
    [[ -z "$svc" || "$svc" == \#* ]] && continue
    if [[ "$key" == "$svc" || "$key" == "cid-$svc" || "$key" == "$ref" || "$key" == "$run_id" \
      || "$key" == "$pull_id" || "$key" == "$run_dig" || "$key" == "$pull_dig" ]]; then
      case "$col" in
        ref) printf '%s' "$ref" ;;
        run_id) printf '%s' "$run_id" ;;
        run_dig) printf '%s' "$run_dig" ;;
        pull_id) printf '%s' "$pull_id" ;;
        pull_dig) printf '%s' "$pull_dig" ;;
        revision) printf '%s' "$revision" ;;
        *) return 1 ;;
      esac
      return 0
    fi
  done < "${STUB_IMAGES:?}"
  return 1
}
format_arg() {
  local prev="" arg
  for arg in "$@"; do
    if [[ "$prev" == -f || "$prev" == --format ]]; then
      printf '%s' "$arg"
      return 0
    fi
    prev=$arg
  done
}
if [[ "$1" == run ]]; then
  exit 0
fi
if [[ "$1" == compose ]]; then
  joined="$*"
  if [[ "$joined" == *" config"* ]]; then
    printf 'services:\n'
    while IFS=$'\t' read -r svc ref run_id run_dig pull_id pull_dig revision run_revision || [[ -n "${svc:-}" ]]; do
      [[ -z "${svc:-}" || "$svc" == \#* ]] && continue
      printf '  %s:\n    image: %s\n' "$svc" "$ref"
    done < "${STUB_IMAGES:?}"
    exit 0
  fi
  if [[ "$joined" == *" pull" ]]; then
    exit 0
  fi
  if [[ "$joined" == *" ps"* ]]; then
    svc=${*: -1}
    case "$svc" in -a|-aq|-q) svc=pantry ;; esac
    id=$(tsv_col "$svc" run_id || true)
    [[ -n "$id" ]] && printf 'cid-%s\n' "$svc"
    exit 0
  fi
  if [[ "$joined" == *" up "* || "$joined" == *" up" ]]; then
    exit 0
  fi
  exit 0
fi
if [[ "$1" == cp ]]; then
  container_path=$2
  dest=$3
  if [[ "$container_path" == *"/usr/share/stockbot/host-bundle"* ]]; then
    src=${STUB_HOST_BUNDLE_CP:-${STUB_HOST_BUNDLE:-}}
    if [[ -n "$src" && -d "$src" ]]; then
      [[ -n "${STUB_DOCKER_CP_SLEEP_SEC:-}" ]] && sleep "$STUB_DOCKER_CP_SLEEP_SEC"
      mkdir -p "$dest"
      cp -a "$src/." "$dest/"
      exit 0
    fi
  fi
  echo "stub docker cp: missing bundle" >&2
  exit 1
fi
if [[ "$1" == image && "$2" == inspect ]]; then
  format=$(format_arg "$@")
  target=${*: -1}
  if [[ "$format" == *org.opencontainers.image.revision* ]]; then
    tsv_col "$target" revision || printf '\n'
    exit 0
  fi
  if [[ "$format" == *RepoDigests* ]]; then
    tsv_col "$target" pull_dig || printf '\n'
    exit 0
  fi
  if [[ "$format" == *'.Id'* ]]; then
    tsv_col "$target" pull_id || printf '\n'
    exit 0
  fi
  exit 0
fi
if [[ "$1" == inspect ]]; then
  format=$(format_arg "$@")
  target=${*: -1}
  if [[ "$format" == *'{{.State.Status}} {{.RestartCount}}'* ]]; then
    printf 'running 0\n'
    exit 0
  fi
  if [[ "$format" == *'{{.State.Status}}'* ]]; then
    printf 'running\n'
    exit 0
  fi
  if [[ "$format" == *'{{.RestartCount}}'* ]]; then
    printf '0\n'
    exit 0
  fi
  if [[ "$format" == *'{{.State.StartedAt}}'* ]]; then
    printf '2026-01-01T00:00:00.000000000Z\n'
    exit 0
  fi
  if [[ "$format" == *'{{.Config.Image}}'* ]]; then
    tsv_col pantry ref || printf 'ghcr.io/rhionin/pantry:latest\n'
    exit 0
  fi
  if [[ "$format" == *RepoDigests* ]]; then
    tsv_col "$target" pull_dig || printf '\n'
    exit 0
  fi
  if [[ "$format" == *'.State.Running'* ]]; then
    id=$(tsv_col pantry run_id || true)
    printf 'true %s\n' "$id"
    exit 0
  fi
  if [[ "$format" == *'.Id'* ]]; then
    printf 'cid-pantry\n'
    exit 0
  fi
fi
exit 0
EOF
  cat > "$bin/curl" << 'EOF'
#!/usr/bin/env bash
url=""
for arg in "$@"; do
  case "$arg" in
    http://*|https://*) url=$arg ;;
  esac
done
if [[ "$url" == *api.github.com/repos/Rhionin/stockbot/compare/* ]]; then
  if [[ -n "${STUB_GITHUB_COMPARE_COUNT_FILE:-}" ]]; then
    n=0
    [[ -f "$STUB_GITHUB_COMPARE_COUNT_FILE" ]] && n=$(<"$STUB_GITHUB_COMPARE_COUNT_FILE")
    n=$((n + 1))
    printf '%s' "$n" >"$STUB_GITHUB_COMPARE_COUNT_FILE"
  fi
  case "${PANTRY_HARNESS_GITHUB_COMPARE_STATUS:-${STUB_GITHUB_COMPARE_STATUS:-ahead}}" in
    unreachable) exit 22 ;;
    diverged)
      printf '{"status":"diverged","files":[{"filename":"x","status":"modified"}]}'
      exit 0
      ;;
    identical)
      printf '{"status":"identical","ahead_by":0,"behind_by":0,"files":[]}'
      exit 0
      ;;
    *)
      printf '{"status":"ahead","ahead_by":1,"behind_by":0,"files":[]}'
      exit 0
      ;;
  esac
fi
if [[ "$url" == *"/health"* ]]; then
  if [[ -n "${STUB_HEALTH_COUNT_FILE:-}" ]]; then
    n=0
    [[ -f "$STUB_HEALTH_COUNT_FILE" ]] && n=$(<"$STUB_HEALTH_COUNT_FILE")
    n=$((n + 1))
    printf '%s' "$n" >"$STUB_HEALTH_COUNT_FILE"
    if [[ -n "${STUB_SUBSET_HEALTH_SLOW_SEC:-}" && "$n" -ge "${STUB_SUBSET_HEALTH_SLOW_AFTER:-3}" ]]; then
      sleep "$STUB_SUBSET_HEALTH_SLOW_SEC"
    fi
  fi
  printf '{"status":"ok"}'
  exit 0
fi
if [[ "$url" == *"/api/build"* ]]; then
  printf '%s' "${STUB_BUILD_BODY:-{\"commit\":\"0123456789abcdef0123456789abcdef01234567\"}}"
  exit 0
fi
exit 0
EOF
  chmod +x "$bin/docker" "$bin/curl"
  # One ln per directory, no basename fork: this runs for every case, and a
  # fork per binary cost seconds each time.
  local d p cmd links
  for d in /usr/bin /bin; do
    [[ -d "$d" ]] || continue
    links=()
    for p in "$d"/*; do
      [[ -x "$p" ]] || continue
      cmd=${p##*/}
      case "$cmd" in docker|curl|mv|cp|chmod|flock|systemd-analyze) continue ;; esac
      [[ -e "$bin/$cmd" ]] && continue
      links+=("$p")
    done
    [[ ${#links[@]} -eq 0 ]] || ln -sf -- "${links[@]}" "$bin/"
  done
}

write_host_images() {
  local dest="$1" run_id="$2" run_dig="$3" pull_id="$4" pull_dig="$5" revision="$6"
  cat > "$dest" << EOF
pantry	ghcr.io/rhionin/pantry:latest	${run_id}	${run_dig}	${pull_id}	${pull_dig}	${revision}	${revision}
caddy	caddy:2.11.7-alpine	sha256:runcaddy	caddy@sha256:oldcaddy	sha256:runcaddy	caddy@sha256:oldcaddy
EOF
}

init_initialized_host_subset_state() {
  local pantry="$1" revision="${2:-$TEST_REV}"
  PANTRY_DIR="$pantry" bash -c '
    set -euo pipefail
    source "$1"
    snap="$PANTRY_DIR/host-setup-state/lkg"
    mkdir -p "$snap/files"
    for id in 1 2 3 4; do
      cp "$(host_txn_target_dest "$id")" "$snap/files/$id"
    done
    host_manifest_build_installed "'"$revision"'" "$snap/manifest"
    host_snapshot_verify "$snap"
    mkdir -p "$PANTRY_DIR/host-setup-state"
    HOST_CTRL_PHASE=clean
    HOST_CTRL_COMMITTED="'"$revision"'"
    HOST_CTRL_TARGET=none
    HOST_CTRL_PREV_MANIFEST=none
    HOST_CTRL_CAND_MANIFEST=none
    HOST_CTRL_REASON=none
    HOST_CTRL_FAILED_TARGET=none
    host_control_publish
  ' _ "$UPDATE"
}

prepare_root() {
  local root="$1"
  mkdir -p "$root/systemd" "$root/deploy-trigger"
  cp "$ROOT/deploy/publish-mode.sh" "$ROOT/deploy/runtime-setup.sh" "$ROOT/deploy/vapid-env.sh" "$root/"
  cp "$ROOT/deploy/systemd/pantry-update.sh" "$ROOT/deploy/systemd/pantry-backup.sh" "$root/systemd/"
  chmod +x "$root/systemd/pantry-update.sh" "$root/systemd/pantry-backup.sh"
  cp "$ROOT/deploy/systemd/pantry-update.service" "$ROOT/deploy/systemd/pantry-update.timer" \
    "$ROOT/deploy/systemd/pantry-update.path" "$ROOT/deploy/systemd/pantry-backup.service" \
    "$ROOT/deploy/systemd/pantry-backup.timer" "$root/systemd/" 2>/dev/null || true
  cat > "$root/.env" << 'EOF'
HOST_PORT=8080
PUBLIC_HOST=
PANTRY_IMAGE_TAG=latest
EOF
  cat > "$root/docker-compose.yml" << 'EOF'
services:
  pantry:
    image: ghcr.io/rhionin/pantry:latest
EOF
  mkdir -p "$root/setup"
}

write_lkg_snapshot() {
  local root="$1" revision="${2:-$TEST_REV}"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    # shellcheck disable=SC1091
    source "$1"
    snap="$PANTRY_DIR/host-setup-state/lkg"
    mkdir -p "$snap/files"
    for id in 1 2 3 4; do
      src="$(host_txn_target_dest "$id")"
      cp "$src" "$snap/files/$id"
      chmod "$(stat -c "%a" "$src" 2>/dev/null || stat -f "%OLp" "$src")" "$snap/files/$id"
    done
    host_manifest_build_installed "'"$revision"'" "$snap/manifest"
    host_snapshot_verify "$snap"
  ' _ "$UPDATE" || fail "write_lkg_snapshot failed (revision=${revision})"
}

write_pending_control_file() {
  local root="$1" phase="${2:-applying}" reason="${3:-interrupted}" \
    committed="${4:-$TEST_REV}" target="${5:-none}" failed="${6:-none}"
  mkdir -p "$root/host-setup-state"
  {
    printf 'version=1\nphase=%s\noriginal_reason=%s\n' "$phase" "$reason"
    printf 'committed_revision=%s\n' "$committed"
    printf 'target_revision=%s\n' "$target"
    printf 'previous_manifest_sha256=none\n'
    printf 'candidate_manifest_sha256=none\n'
    printf 'failed_target_sha=%s\n' "$failed"
  } >"$root/host-setup-state/control"
}

write_clean_control() {
  local root="$1" revision="${2:-$TEST_REV}"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    mkdir -p "$PANTRY_DIR/host-setup-state"
    HOST_CTRL_PHASE=clean
    HOST_CTRL_COMMITTED="'"$revision"'"
    HOST_CTRL_TARGET=none
    HOST_CTRL_PREV_MANIFEST=none
    HOST_CTRL_CAND_MANIFEST=none
    HOST_CTRL_REASON=none
    HOST_CTRL_FAILED_TARGET=none
    host_control_publish
  ' _ "$UPDATE"
}

write_deploy_state_dir() {
  local state="$1"
  mkdir -p "$state"
  printf 'pantry\tghcr.io/rhionin/pantry:latest\n' >"$state/refs.tsv"
  printf 'pantry\tcid-pantry\t%s\n' "${STUB_RUNNING_ROW_DIGEST:-sha256:deadbeef}" >"$state/running.tsv"
}

stage_host_bundle_for_subset() {
  local src="$1" omit_path="${2:-0}"
  mkdir -p "$src/systemd"
  cp "$ROOT/deploy/publish-mode.sh" "$ROOT/deploy/runtime-setup.sh" "$ROOT/deploy/vapid-env.sh" "$src/"
  cp "$ROOT/deploy/systemd/pantry-backup.sh" "$ROOT/deploy/systemd/pantry-update.sh" "$src/systemd/"
  cp "$ROOT/deploy/systemd/pantry-update.service" "$ROOT/deploy/systemd/pantry-update.timer" \
    "$ROOT/deploy/systemd/pantry-backup.service" \
    "$ROOT/deploy/systemd/pantry-backup.timer" "$src/systemd/"
  if [[ "$omit_path" -eq 0 ]]; then
    cp "$ROOT/deploy/systemd/pantry-update.path" "$src/systemd/"
  fi
}

stat_mode_octal() {
  local path="$1"
  stat -c '%a' "$path" 2>/dev/null || stat -f '%OLp' "$path"
}

run_subset_refresh_case() {
  local root="$1" state="$2" work="$3" stage="$4" image_rev="$5"
  PANTRY_DIR="$root" STUB_HOST_BUNDLE_CP="$stage" STUB_IMAGE_REVISION="$image_rev" \
    STUB_IMAGE_ID=sha256:deadbeef STUB_REPO_DIGEST_LINE=ghcr.io/rhionin/pantry@sha256:deadbeef \
    STUB_RUNNING_ROW_DIGEST=sha256:deadbeef STUB_RUNNING_IMAGE_ID=sha256:deadbeef \
    STUB_GITHUB_COMPARE_STATUS=ahead \
    PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    host_state_validate
    rc=0
    host_subset_refresh_from_image "'"$state"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE"
}

run_entry_trace() {
  local root="$1" trace="$2"
  local work bin
  work=$(mktemp -d)
  bin="$work/bin"
  make_bin "$bin"
  : >"$trace"
  set +e
  PANTRY_HARNESS_ENTRY_TRACE="$trace" \
    PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$bin:$PATH" \
    bash -c "$(declare -f pantry_harness_trace_overrides); set -euo pipefail; source \"$UPDATE\"; pantry_harness_trace_overrides; pantry_update_main" \
    >/dev/null 2>&1
  set -e
  rm -rf "$work"
}

assert_order_before_source() {
  local trace="$1"
  local lock_line source_line flags_line trigger_line
  lock_line=$(grep -n '^deploy_lock$' "$trace" | head -1 | cut -d: -f1 || true)
  source_line=$(grep -n '^publish-mode-source$' "$trace" | head -1 | cut -d: -f1 || true)
  [[ -n "$lock_line" && -n "$source_line" ]] || fail "missing lock or publish-mode trace markers"
  [[ "$lock_line" -lt "$source_line" ]] || fail "publish-mode sourced before deploy lock"
  flags_line=$(grep -n '^host_flags_read$' "$trace" | head -1 | cut -d: -f1 || true)
  [[ -n "$flags_line" && "$flags_line" -lt "$source_line" ]] \
    || fail "flags read after publish-mode source"
  trigger_line=$(grep -n '^deploy_trigger_dir_ready$' "$trace" | head -1 | cut -d: -f1 || true)
  [[ -n "$trigger_line" && "$flags_line" -lt "$trigger_line" && "$trigger_line" -lt "$source_line" ]] \
    || fail "deploy-trigger mkdir must run after flags and before publish-mode source"
}

# --- fault-matrix cases (mapping comments in brief) ---

test_entry_order_recovery_before_publish_mode_sources_and_flags() {
  local trace_root
  trace_root=$(mktemp -d)
  prepare_root "$trace_root"
  run_entry_trace "$trace_root" "$trace_root/trace.log"
  assert_order_before_source "$trace_root/trace.log"
  rm -rf "$trace_root"
}

test_pending_recovery_exits_nonzero_before_image_work() {
  local pend_root work state rc
  pend_root=$(mktemp -d)
  prepare_root "$pend_root"
  write_lkg_snapshot "$pend_root"
  write_pending_control_file "$pend_root"
  state="$pend_root/host-setup-state"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$pend_root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$pend_root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "pending recovery should exit nonzero"
  [[ "$(awk -F= '$1=="phase"{print $2;exit}' "$state/control")" == recovered ]]
  rm -rf "$pend_root" "$work"
}

test_invalid_flag_matrix_pantry_host_refresh_invalid() {
  local env_root rc
  env_root=$(mktemp -d)
  prepare_root "$env_root"
  printf 'PANTRY_AUTO_SETUP=on\n' >>"$env_root/.env"
  set +e
  PANTRY_HOST_REFRESH=bad PANTRY_DIR="$env_root" bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    exit "$HOST_FLAG_ANY_INVALID"
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 1 ]] || fail "invalid PANTRY_HOST_REFRESH should set HOST_FLAG_ANY_INVALID"
  rm -rf "$env_root"
}

test_invalid_flag_matrix_either_invalid_wins_over_valid_other() {
  local both_invalid
  both_invalid=$(mktemp -d)
  prepare_root "$both_invalid"
  PANTRY_DIR="$both_invalid" PANTRY_HOST_REFRESH=maybe PANTRY_AUTO_SETUP=on bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 1 ]]
  ' _ "$UPDATE"
  rm -rf "$both_invalid"
}

test_pantry_auto_setup_env_beats_dot_env() {
  local auto_root
  auto_root=$(mktemp -d)
  prepare_root "$auto_root"
  printf 'PANTRY_AUTO_SETUP=off\n' >>"$auto_root/.env"
  PANTRY_DIR="$auto_root" PANTRY_AUTO_SETUP=on bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_AUTO_SETUP" == on ]]
  ' _ "$UPDATE"
  rm -rf "$auto_root"
}

test_flag_matrix_both_off_valid() {
  local off_root
  off_root=$(mktemp -d)
  prepare_root "$off_root"
  PANTRY_DIR="$off_root" PANTRY_HOST_REFRESH=off PANTRY_AUTO_SETUP=off bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 0 ]]
    [[ "$HOST_FLAG_HOST_REFRESH" == deny ]]
    [[ "$HOST_FLAG_AUTO_SETUP" == off ]]
  ' _ "$UPDATE"
  rm -rf "$off_root"
}

test_guard_rejects_coordinator_change_whole_bundle() {
  local guard_root stage
  guard_root=$(mktemp -d)
  prepare_root "$guard_root"
  stage="$guard_root/stage"
  mkdir -p "$stage/systemd"
  cp "$guard_root/publish-mode.sh" "$guard_root/runtime-setup.sh" "$guard_root/vapid-env.sh" "$stage/"
  cp "$guard_root/systemd/pantry-backup.sh" "$stage/systemd/"
  cp "$guard_root/systemd/pantry-update.sh" "$stage/systemd/"
  printf '\n# changed\n' >>"$stage/systemd/pantry-update.sh"
  PANTRY_DIR="$guard_root" bash -c '
    set -euo pipefail
    source "$1"
    host_guard_validate "'"$stage"'" && exit 1 || exit 0
  ' _ "$UPDATE"
  rm -rf "$guard_root"
}

test_idempotent_restore_converges_manifest_driven() {
  local restore_root
  restore_root=$(mktemp -d)
  prepare_root "$restore_root"
  write_lkg_snapshot "$restore_root"
  printf '\n# drift\n' >>"$restore_root/publish-mode.sh"
  PANTRY_DIR="$restore_root" bash -c '
    set -euo pipefail
    source "$1"
    host_restore_transaction
    cmp -s "$PANTRY_DIR/host-setup-state/lkg/files/1" "$PANTRY_DIR/publish-mode.sh"
  ' _ "$UPDATE"
  rm -rf "$restore_root"
}

test_interrupted_restore_second_pass_converges() {
  local root
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  printf '\n# drift\n' >>"$root/runtime-setup.sh"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_restore_transaction
    host_restore_transaction
    cmp -s "$PANTRY_DIR/host-setup-state/lkg/files/2" "$PANTRY_DIR/runtime-setup.sh"
  ' _ "$UPDATE"
  rm -rf "$root"
}

test_initialized_auto_off_freezes_no_legacy_bypass() {
  local freeze_root
  freeze_root=$(mktemp -d)
  prepare_root "$freeze_root"
  write_lkg_snapshot "$freeze_root"
  write_clean_control "$freeze_root"
  PANTRY_DIR="$freeze_root" bash -c '
    set -euo pipefail
    source "$1"
    HOST_STATE_INITIALIZED=1
    HOST_FLAG_AUTO_SETUP=off
    HOST_FLAG_HOST_REFRESH=allow
    host_should_freeze_writes
  ' _ "$UPDATE" || fail "initialized AUTO off should freeze writes"
  rm -rf "$freeze_root"
}

test_retention_before_prepared_blocks_promotion_with_prior() {
  local prior_root ret_rc
  prior_root=$(mktemp -d)
  prepare_root "$prior_root"
  write_lkg_snapshot "$prior_root"
  mkdir -p "$prior_root/host-setup-state/prior"
  write_clean_control "$prior_root"
  PANTRY_DIR="$prior_root" bash -c '
    set -euo pipefail
    source "$1"
    host_retained_prior_present || exit 1
  ' _ "$UPDATE" || fail "retained prior must be detected"
  set +e
  PANTRY_DIR="$prior_root" bash -c '
    set -euo pipefail
    source "$1"
    host_retained_prior_present
    host_subset_refresh_from_image /tmp/state
  ' _ "$UPDATE" 2>/dev/null
  ret_rc=$?
  set -e
  [[ "$ret_rc" -eq 3 ]] || fail "retained prior should refuse promotion (rc=$ret_rc)"
  rm -rf "$prior_root"
}

test_uninitialized_auto_on_refuses_legacy_refresh() {
  local uninit_auto
  uninit_auto=$(mktemp -d)
  prepare_root "$uninit_auto"
  PANTRY_DIR="$uninit_auto" bash -c '
    set -euo pipefail
    source "$1"
    HOST_STATE_INITIALIZED=0
    HOST_FLAG_AUTO_SETUP=on
    HOST_FLAG_HOST_REFRESH=allow
    HOST_FLAG_ANY_INVALID=0
    rc=0
    refresh_host_scripts_from_image /tmp/x || rc=$?
    [[ "$rc" -eq 3 ]]
  ' _ "$UPDATE"
  rm -rf "$uninit_auto"
}

test_corrupt_state_blocks_whole_updater() {
  local corrupt_root work rc
  corrupt_root=$(mktemp -d)
  prepare_root "$corrupt_root"
  touch "$corrupt_root/host-setup-state"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$corrupt_root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$corrupt_root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "corrupt host-setup-state file must block updater"
  rm -rf "$corrupt_root" "$work"
}

test_apply_failure_mid_apply_aborts_to_recovered() {
  local root state rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  PANTRY_HARNESS_APPLY_FAIL_ID=2 PANTRY_DIR="$root" HARNESS_TEST_REV="$TEST_REV" \
    bash -c "$(declare -f pantry_harness_apply_fail_override)
    set -euo pipefail
    source \"\$1\"
    pantry_harness_apply_fail_override
    HOST_CTRL_PHASE=applying
    host_control_load_into_publish_vars
    HOST_CTRL_TARGET=\"\$HARNESS_TEST_REV\"
    host_control_publish
    rc=0
    host_apply_transaction \"\$PANTRY_DIR/host-setup-state/candidate\" || rc=1
    [[ \"\$rc\" -eq 1 ]]
    host_txn_abort_to_recovered apply_failed \"\$HARNESS_TEST_REV\"
    [[ \"\$(host_control_field phase)\" == recovered ]]
  " _ "$UPDATE"
  rm -rf "$root"
}

test_validation_failure_before_prepared_write() {
  local root stage
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  stage="$root/stage"
  mkdir -p "$stage/systemd"
  cp "$root/publish-mode.sh" "$root/runtime-setup.sh" "$root/vapid-env.sh" "$stage/"
  cp "$root/systemd/pantry-backup.sh" "$stage/systemd/"
  cp "$root/systemd/pantry-update.sh" "$stage/systemd/"
  printf '\nbroken syntax\n' >>"$stage/publish-mode.sh"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_guard_validate "'"$stage"'" || exit 1
    host_subset_validate "'"$stage"'" && exit 1
    [[ "$(host_control_field phase)" == clean ]]
  ' _ "$UPDATE"
  rm -rf "$root"
}

test_health_failure_after_apply() {
  local root work
  root=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  cat > "$work/bin/curl" << 'EOF'
#!/usr/bin/env bash
exit 1
EOF
  chmod +x "$work/bin/curl"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    mkdir -p "$PANTRY_DIR/host-setup-state/candidate/files"
    for id in 1 2 3 4; do
      cp "$PANTRY_DIR/host-setup-state/lkg/files/$id" "$PANTRY_DIR/host-setup-state/candidate/files/$id"
    done
    cp "$PANTRY_DIR/host-setup-state/lkg/manifest" "$PANTRY_DIR/host-setup-state/candidate/manifest"
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate"
    host_txn_post_apply_validate
    host_txn_health_validate /tmp/x && exit 1 || exit 0
  ' _ "$UPDATE"
  rm -rf "$root" "$work"
}

test_health_ok_post_apply_validation_mismatch_fails() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  printf '\nif [[\n' >>"$root/publish-mode.sh"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    mkdir -p "$PANTRY_DIR/host-setup-state/candidate/files"
    cp "$PANTRY_DIR/publish-mode.sh" "$PANTRY_DIR/host-setup-state/candidate/files/1"
    for id in 2 3 4; do
      cp "$PANTRY_DIR/host-setup-state/lkg/files/$id" "$PANTRY_DIR/host-setup-state/candidate/files/$id"
    done
    host_manifest_build_installed "'"$TEST_REV"'" "$PANTRY_DIR/host-setup-state/candidate/manifest"
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate"
    HOST_CTRL_TARGET="'"$TEST_REV"'"
    host_txn_post_apply_validate && exit 1 || exit 0
  ' _ "$UPDATE"
  rm -rf "$root"
}

test_interrupt_marker_prepared_via_pantry_test_interrupt_at() {
  local root rc trace
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  trace=$(mktemp)
  set +e
  PANTRY_HARNESS_INTERRUPT_AT=prepared PANTRY_HARNESS_TRACE="$trace" PANTRY_DIR="$root" \
    HARNESS_TEST_REV="$TEST_REV" bash -c "$(declare -f pantry_harness_trace_overrides)
    set -euo pipefail
    source \"\$1\"
    pantry_harness_trace_overrides
    staged=\"\$PANTRY_DIR/stage\"
    mkdir -p \"\$staged/systemd\"
    cp \"\$PANTRY_DIR/publish-mode.sh\" \"\$PANTRY_DIR/runtime-setup.sh\" \"\$PANTRY_DIR/vapid-env.sh\" \"\$staged/\"
    cp \"\$PANTRY_DIR/systemd/pantry-backup.sh\" \"\$staged/systemd/\"
    cp \"\$PANTRY_DIR/systemd/pantry-update.sh\" \"\$staged/systemd/\"
    host_snapshot_build_from_staged \"\$PANTRY_DIR/host-setup-state/candidate\" \"\$staged\" \"\$HARNESS_TEST_REV\"
    cand_man=\$(host_manifest_hash \"\$PANTRY_DIR/host-setup-state/candidate/manifest\")
    HOST_CTRL_PHASE=prepared
    HOST_CTRL_TARGET=\"\$HARNESS_TEST_REV\"
    HOST_CTRL_CAND_MANIFEST=\$cand_man
    host_control_publish
    host_txn_test_hook prepared
  " _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 42 ]] || fail "interrupt at prepared expected rc 42 (got $rc)"
  grep -q '^prepared$' "$trace"
  rm -f "$trace"
  rm -rf "$root"
}

test_interrupt_marker_pending_recovery() {
  local root trace rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  trace=$(mktemp)
  write_pending_control_file "$root"
  set +e
  PANTRY_HARNESS_TRACE="$trace" PANTRY_DIR="$root" bash -c "$(declare -f pantry_harness_trace_overrides); set -euo pipefail; source \"\$1\"; pantry_harness_trace_overrides; HOST_STATE_INITIALIZED=1; host_recover_pending" _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 2 ]]
  grep -q '^pending-recover$' "$trace"
  rm -f "$trace"
  rm -rf "$root"
}

test_manifest_parse_rejects_unknown_lines() {
  local man
  man=$(mktemp)
  printf 'version=1\nrevision=%s\nbogus,row\n' "$TEST_REV" >"$man"
  PANTRY_DIR=/tmp bash -c '
    set -euo pipefail
    source "$1"
    host_manifest_parse_validate "'"$man"'" && exit 1 || exit 0
  ' _ "$UPDATE"
  rm -f "$man"
}

test_host_seed_refused_without_test_allow_manual_seed() {
  PANTRY_DIR=/tmp bash -c '
    set -euo pipefail
    source "$1"
    host_seed_from_manifest /x && exit 1 || exit 0
  ' _ "$UPDATE"
}

test_coordinator_temp_prefix_host_txn_v1() {
  PANTRY_DIR=/tmp bash -c '
    set -euo pipefail
    source "$1"
    grep -q "host-txn-v1" "$1"
  ' _ "$UPDATE" || fail "coordinator must use host-txn-v1 temp prefix"
}

test_protected_byte_and_mode_invariance_vs_frozen_base() {
  local path git_blob work_blob spec pinned_blob
  for path in "${PROTECTED[@]}"; do
    if spec=$(protected_pin_lookup "$path"); then
      pinned_blob=${spec#*|}
      work_blob=$(git -C "$ROOT" ls-files -s "$path" | awk '{print $2}')
      [[ "$work_blob" == "$pinned_blob" ]] \
        || fail "git index blob drift on pinned path $path (protected)"
      continue
    fi
    git_blob=$(git -C "$ROOT" ls-tree "${BASE_SHA}" "$path" | awk '{print $1}')
    work_blob=$(git -C "$ROOT" ls-files -s "$path" | awk '{print $1}')
    [[ "$git_blob" == "$work_blob" ]] || fail "git index mode drift on $path (protected)"
  done
}

test_sigkill_simulation_second_entry_recovers_pending() {
  local root work rc1 rc2
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_pending_control_file "$root"
  printf '\n# mid-apply-drift\n' >>"$root/publish-mode.sh"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc1=$?
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc2=$?
  set -e
  [[ "$rc1" -ne 0 && "$rc2" -ne 0 ]] || fail "sigkill-sim entries must exit nonzero"
  cmp -s "$root/host-setup-state/lkg/files/1" "$root/publish-mode.sh" \
    || fail "recovery must converge publish-mode to lkg manifest"
  rm -rf "$root" "$work"
}

test_ancestry_unreachable_defers_without_fatal() {
  local root state work rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  state=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  STUB_GITHUB_COMPARE_STATUS=unreachable PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_subset_refresh_from_image "'"$state"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 1 ]] || fail "unreachable ancestry should defer with rc 1 (got $rc)"
  PANTRY_DIR="$root" bash -c 'source "$1"; [[ "$(host_control_field phase)" == clean ]]' _ "$UPDATE" \
    || fail "unreachable ancestry must not publish prepared"
  rm -rf "$root" "$state" "$work"
}

test_ancestry_not_on_master_refuses_without_poison() {
  local root state work rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  state=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  STUB_GITHUB_COMPARE_STATUS=diverged PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_subset_refresh_from_image "'"$state"'" || rc=$?
    [[ "$rc" -eq 1 ]]
    [[ "$(host_control_field phase)" == clean ]]
  ' _ "$UPDATE"
  rm -rf "$root" "$state" "$work"
}

test_mixed_version_four_script_entry_recovery() {
  local root work rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  printf '\n# candidate-mix\n' >"$root/host-setup-state/candidate/files/1"
  cp "$root/runtime-setup.sh" "$root/host-setup-state/candidate/files/2"
  write_pending_control_file "$root" applying apply_failed "$TEST_REV" "$TEST_REV" "$TEST_REV"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "mixed-version pending must block normal exit 0"
  cmp -s "$root/publish-mode.sh" "$root/host-setup-state/lkg/files/1" \
    || fail "mixed-version recovery must restore lkg publish-mode"
  rm -rf "$root" "$work"
}

test_interrupt_marker_committing_phase() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  cp "$root/host-setup-state/lkg/"{manifest,files/*} "$root/host-setup-state/candidate/" 2>/dev/null || true
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  set +e
  PANTRY_HARNESS_INTERRUPT_AT=committing PANTRY_DIR="$root" HARNESS_TEST_REV="$TEST_REV" \
    bash -c "$(declare -f pantry_harness_trace_overrides)
    set -euo pipefail
    source \"\$1\"
    pantry_harness_trace_overrides
    HOST_CTRL_PHASE=committing
    HOST_CTRL_TARGET=\"\$HARNESS_TEST_REV\"
    host_control_publish
    host_txn_test_hook committing
  " _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 42 ]] || fail "interrupt at committing expected rc 42"
  rm -rf "$root"
}

test_invalid_flag_matrix_pantry_auto_setup_invalid() {
  local root
  root=$(mktemp -d)
  prepare_root "$root"
  PANTRY_DIR="$root" PANTRY_AUTO_SETUP=broken bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 1 ]]
  ' _ "$UPDATE"
  rm -rf "$root"
}

test_deploy_lock_uses_real_flock_serialization() {
  local root lock pid rc
  root=$(mktemp -d)
  mkdir -p "$root/deploy-trigger"
  lock="$root/deploy-trigger/.lock"
  ( exec 9>"$lock"; flock -x 9; sleep 3; ) &
  pid=$!
  sleep 0.2
  prepare_root "$root"
  work=$(mktemp -d)
  make_bin "$work/bin"
  rm -f "$work/bin/flock"
  ln -sf "$(command -v flock)" "$work/bin/flock"
  set +e
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    timeout 5 bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc=$?
  set -e
  wait "$pid" 2>/dev/null || true
  [[ "$rc" -ne 0 ]] || fail "blocked lock holder should not finish healthy deploy quickly"
  rm -rf "$root" "$work"
}

test_host_run_bounded_reaps_grandchild_ignoring_term() {
  local root ign marker rc
  root=$(mktemp -d)
  marker="pantry-bounded-survivor-$$-RANDOM"
  ign="$root/ignore-term.sh"
  cat >"$ign" <<EOF
#!/usr/bin/env bash
( trap true TERM; exec -a "${marker}-child" sleep 300 ) &
exec -a "${marker}-parent" sleep 300
EOF
  chmod +x "$ign"
  set +e
  PANTRY_DIR=/tmp bash -c '
    set -euo pipefail
    source "$1"
    host_run_bounded 1 bash "'"$ign"'" || true
  ' _ "$UPDATE"
  rc=$?
  sleep 0.2
  if pgrep -f "$marker" >/dev/null 2>&1; then
    rc=97
  fi
  set -e
  [[ "$rc" -eq 0 ]] || fail "bounded run left processes alive (rc=$rc)"
  rm -rf "$root"
}

live_signal_fresh_entries_converge() {
  local root="$1" work="$2" rc1 rc2
  set +e
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc1=$?
  PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >/dev/null 2>&1
  rc2=$?
  set -e
  [[ "$rc1" -ne 0 && "$rc2" -ne 0 ]] || return 1
  cmp -s "$root/host-setup-state/lkg/files/1" "$root/publish-mode.sh"
}

test_live_signal_term_during_applying_recovery_converges() {
  local root coord
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_pending_control_file "$root"
  printf '\n# applying-live-signal-drift\n' >>"$root/publish-mode.sh"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_HARNESS_MV_HOLD=publish-mode.sh PATH="$work/bin:$PATH" \
    PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_recover_pending
  ' _ "$root/systemd/pantry-update.sh" &
  coord=$!
  sleep 0.35
  kill -TERM "$coord" 2>/dev/null || true
  sleep 0.1
  kill -KILL "$coord" 2>/dev/null || true
  wait "$coord" 2>/dev/null || true
  set -e
  live_signal_fresh_entries_converge "$root" "$work" \
    || fail "live TERM during applying must recover to lkg bytes"
  rm -rf "$work" "$root"
}

test_live_signal_int_during_applying_recovery_converges() {
  local root coord work
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_pending_control_file "$root"
  printf '\n# applying-int-drift\n' >>"$root/publish-mode.sh"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_HARNESS_MV_HOLD=publish-mode.sh PATH="$work/bin:$PATH" \
    PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_recover_pending
  ' _ "$root/systemd/pantry-update.sh" &
  coord=$!
  sleep 0.35
  kill -INT "$coord" 2>/dev/null || true
  sleep 0.1
  kill -KILL "$coord" 2>/dev/null || true
  wait "$coord" 2>/dev/null || true
  set -e
  live_signal_fresh_entries_converge "$root" "$work" \
    || fail "live INT during applying must recover to lkg bytes"
  rm -rf "$work" "$root"
}

test_live_signal_term_during_committing_recovery_converges() {
  local root coord
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  printf '\n# commit-live-marker\n' >>"$root/host-setup-state/candidate/files/1"
  work=$(mktemp -d)
  make_bin "$work/bin"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate"
  ' _ "$root/systemd/pantry-update.sh"
  write_pending_control_file "$root"
  set +e
  PANTRY_HARNESS_MV_HOLD=host-setup-state/lkg PATH="$work/bin:$PATH" \
    PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_commit_transaction
  ' _ "$root/systemd/pantry-update.sh" &
  coord=$!
  sleep 0.35
  kill -TERM "$coord" 2>/dev/null || true
  sleep 0.1
  kill -KILL "$coord" 2>/dev/null || true
  wait "$coord" 2>/dev/null || true
  set -e
  live_signal_fresh_entries_converge "$root" "$work" \
    || fail "live TERM during committing must recover to lkg bytes"
  rm -rf "$work" "$root"
}

test_live_signal_int_during_committing_recovery_converges() {
  local root coord
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  printf '\n# commit-int-marker\n' >>"$root/host-setup-state/candidate/files/1"
  work=$(mktemp -d)
  make_bin "$work/bin"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate"
  ' _ "$root/systemd/pantry-update.sh"
  write_pending_control_file "$root"
  set +e
  PANTRY_HARNESS_MV_HOLD=host-setup-state/lkg PATH="$work/bin:$PATH" \
    PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_commit_transaction
  ' _ "$root/systemd/pantry-update.sh" &
  coord=$!
  sleep 0.35
  kill -INT "$coord" 2>/dev/null || true
  sleep 0.1
  kill -KILL "$coord" 2>/dev/null || true
  wait "$coord" 2>/dev/null || true
  set -e
  live_signal_fresh_entries_converge "$root" "$work" \
    || fail "live INT during committing must recover to lkg bytes"
  rm -rf "$work" "$root"
}

test_failed_target_sha_blocks_same_revision_retry() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
    host_state_validate
    HOST_CTRL_PHASE=clean
    HOST_CTRL_FAILED_TARGET="'"$TEST_REV"'"
    HOST_CTRL_TARGET=none
    host_control_publish
    rc=0
    host_target_retry_allowed "'"$TEST_REV"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 1 ]] || fail "same failed target revision must be refused (rc=$rc)"
  rm -rf "$root"
}

test_failed_target_sha_permits_different_candidate_revision() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
    host_state_validate
    HOST_CTRL_PHASE=clean
    HOST_CTRL_FAILED_TARGET="'"$TEST_REV"'"
    HOST_CTRL_TARGET=none
    host_control_publish
    rc=0
    host_target_retry_allowed "'"$TEST_OTHER_REV"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 0 ]] || fail "different candidate revision must pass retry guard (rc=$rc)"
  rm -rf "$root"
}

test_failed_target_sha_subset_refresh_refuses_same_image_revision() {
  local root state work stage rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_state_validate
    HOST_CTRL_PHASE=clean
    HOST_CTRL_FAILED_TARGET="'"$TEST_REV"'"
    HOST_CTRL_TARGET=none
    host_control_publish
  ' _ "$UPDATE"
  state=$(mktemp -d)
  write_deploy_state_dir "$state"
  work=$(mktemp -d)
  make_bin "$work/bin"
  stage="$work/host-bundle"
  stage_host_bundle_for_subset "$stage"
  set +e
  PANTRY_DIR="$root" STUB_HOST_BUNDLE_CP="$stage" STUB_IMAGE_REVISION="$TEST_REV" \
    STUB_IMAGE_ID=sha256:deadbeef STUB_REPO_DIGEST_LINE=ghcr.io/rhionin/pantry@sha256:deadbeef \
    STUB_RUNNING_ROW_DIGEST=sha256:deadbeef STUB_RUNNING_IMAGE_ID=sha256:deadbeef \
    PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
    HOST_FLAG_AUTO_SETUP=on
    host_flags_read
    host_state_validate
    rc=0
    host_subset_refresh_from_image "'"$state"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" >"$work/out" 2>&1
  rc=$?
  set -e
  [[ "$rc" -eq 3 ]] || fail "subset refresh must refuse same failed revision (rc=$rc): $(cat "$work/out")"
  grep -q 'blocks retry for failed target' "$work/out" \
    || fail "subset refresh must cite failed-target retry block: $(cat "$work/out")"
  rm -rf "$root" "$state" "$work"
}

test_pantry_test_skip_bundle_provenance_does_not_bypass_production_script() {
  local root state rc
  root=$(mktemp -d)
  prepare_root "$root"
  state=$(mktemp -d)
  write_deploy_state_dir "$state"
  printf 'pantry\tcid-pantry\tsha256:mismatch\n' >"$state/running.tsv"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_state_validate
    rc=0
    host_bundle_provenance_ok "'"$state"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "PANTRY_TEST_SKIP_BUNDLE_PROVENANCE must not bypass host_bundle_provenance_ok"
  rm -rf "$root" "$state"
}

test_acquire_deploy_lock_does_not_mkdir_deploy_trigger() {
  local body
  body=$(sed -n '/^host_acquire_deploy_lock()/,/^}/p' "$UPDATE")
  # shellcheck disable=SC2016
  if grep -Fq 'mkdir -p "$PANTRY_DIR/deploy-trigger"' <<<"$body"; then
    fail "host_acquire_deploy_lock must not mkdir deploy-trigger"
  fi
}

test_recovered_phase_normalizes_on_entry_and_continues() {
  local root work rc trace
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  {
    printf 'version=1\nphase=recovered\noriginal_reason=apply_failed\n'
    printf 'committed_revision=%s\n' "$TEST_REV"
    printf 'target_revision=%s\n' "$TEST_REV"
    printf 'previous_manifest_sha256=none\n'
    printf 'candidate_manifest_sha256=none\n'
    printf 'failed_target_sha=%s\n' "$TEST_REV"
  } >"$root/host-setup-state/control"
  work=$(mktemp -d)
  make_bin "$work/bin"
  trace="$root/entry-trace.log"
  : >"$trace"
  set +e
  PANTRY_HARNESS_ENTRY_TRACE="$trace" \
    PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 PANTRY_UPDATE_HEALTH_TIMEOUT=0 \
    PATH="$work/bin:$PATH" \
    bash -c "$(declare -f pantry_harness_trace_overrides); set -euo pipefail; source \"$UPDATE\"; pantry_harness_trace_overrides; pantry_update_main" \
    >/dev/null 2>"$work/err"
  set -e
  grep -q 'blocked by host setup state' "$work/err" \
    && fail "recovered state must not block the updater: $(cat "$work/err")"
  [[ "$(awk -F= '$1=="phase"{print $2;exit}' "$root/host-setup-state/control")" == clean ]] \
    || fail "recovered should normalize control to clean on entry"
  grep -q '^host_normalize_recovered$' "$trace" \
    || fail "recovered entry must run host_normalize_recovered"
  grep -q '^publish-mode-source$' "$trace" \
    || fail "recovered entry must pass gate and source publish-mode"
  [[ "$(awk -F= '$1=="failed_target_sha"{print $2;exit}' "$root/host-setup-state/control")" == "$TEST_REV" ]] \
    || fail "failed_target_sha must survive normalization"
  rm -rf "$root" "$work"
}

test_pantry_auto_setup_quoted_in_dot_env_is_invalid() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  printf 'PANTRY_AUTO_SETUP="on"\n' >>"$root/.env"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 1 ]]
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 0 ]] || fail "quoted PANTRY_AUTO_SETUP in .env must be invalid (rc=$rc)"
  rm -rf "$root"
}

test_pantry_auto_setup_duplicate_dot_env_keys_are_invalid() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  printf 'PANTRY_AUTO_SETUP=on\nPANTRY_AUTO_SETUP=off\n' >>"$root/.env"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 1 ]]
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 0 ]] || fail "duplicate PANTRY_AUTO_SETUP keys must be invalid (rc=$rc)"
  rm -rf "$root"
}

test_uninitialized_quoted_auto_setup_blocks_legacy_refresh_on_entry() {
  local root state rc
  root=$(mktemp -d)
  prepare_root "$root"
  printf 'PANTRY_AUTO_SETUP="on"\n' >>"$root/.env"
  state=$(mktemp -d)
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_flags_read
    [[ "$HOST_FLAG_ANY_INVALID" -eq 1 ]]
    rc=0
    refresh_host_scripts_from_image "'"$state"'" || rc=$?
    [[ "$rc" -eq 3 ]]
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -eq 0 ]] || fail "uninitialized quoted AUTO must fail closed at refresh (rc=$rc)"
  rm -rf "$root" "$state"
}

test_systemd_analyze_verify_failure_blocks_subset_validate() {
  local root stage work rc
  root=$(mktemp -d)
  prepare_root "$root"
  stage="$root/stage"
  mkdir -p "$stage/systemd"
  cp "$root/publish-mode.sh" "$root/runtime-setup.sh" "$root/vapid-env.sh" "$stage/"
  cp "$root/systemd/pantry-backup.sh" "$root/systemd/pantry-update.sh" "$stage/systemd/"
  cp "$ROOT/deploy/systemd/pantry-update.service" "$ROOT/deploy/systemd/pantry-update.timer" \
    "$ROOT/deploy/systemd/pantry-update.path" "$ROOT/deploy/systemd/pantry-backup.service" \
    "$ROOT/deploy/systemd/pantry-backup.timer" "$stage/systemd/"
  work=$(mktemp -d)
  make_bin "$work/bin" 1
  set +e
  PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    host_subset_validate "'"$stage"'"
  ' _ "$UPDATE"
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "systemd-analyze verify failure must fail host_subset_validate"
  rm -rf "$root" "$work"
}

test_time_budget_before_commit_restores_lkg_not_clean() {
  local root work stage rc
  root=$(mktemp -d)
  prepare_root "$root"
  printf 'PANTRY_AUTO_SETUP=on\nBACKUP_BEFORE_DEPLOY=off\n' >>"$root/.env"
  init_initialized_host_subset_state "$root" "$TEST_OTHER_REV"
  work=$(mktemp -d)
  make_bin "$work/bin"
  make_bin_deploy_stubs "$work/bin"
  stage="$work/budget-bundle"
  stage_host_bundle_for_subset "$stage"
  printf '\n# budget-commit-marker\n' >>"$stage/publish-mode.sh"
  write_host_images "$root/images.tsv" \
    sha256:runpantry ghcr.io/rhionin/pantry@sha256:runpantry \
    sha256:newpantry ghcr.io/rhionin/pantry@sha256:newpantry \
    "$TEST_OTHER_REV"
  set +e
  STUB_HOST_BUNDLE_CP="$stage" \
    STUB_BUILD_BODY="{\"commit\":\"$TEST_OTHER_REV\"}" \
    STUB_DOCKER_CP_SLEEP_SEC=121 \
    STUB_IMAGES="$root/images.tsv" \
    STUB_GITHUB_COMPARE_STATUS=ahead \
    PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 \
    PANTRY_UPDATE_HEALTH_TIMEOUT=0 PANTRY_UPDATE_SETTLE_SECONDS=0 \
    PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >"$work/out" 2>&1
  rc=$?
  set -e
  [[ "$rc" -eq 3 ]] || fail "updater must exit 3 on time budget (rc=$rc): $(cat "$work/out")"
  [[ "$(awk -F= '$1=="phase"{print $2;exit}' "$root/host-setup-state/control")" == recovered ]] \
    || fail "budget overrun must land in recovered, not clean"
  [[ "$(awk -F= '$1=="original_reason"{print $2;exit}' "$root/host-setup-state/control")" == time_budget_exceeded ]] \
    || fail "budget overrun must record time_budget_exceeded"
  cmp -s "$root/host-setup-state/lkg/files/1" "$root/publish-mode.sh" \
    || fail "budget overrun must restore publish-mode to lkg"
  grep -q 'budget-commit-marker' "$root/publish-mode.sh" \
    && fail "budget overrun must not leave candidate bytes installed"
  rm -rf "$root" "$work"
}

test_restore_preserves_vapid_env_manifest_mode_0644() {
  local root mode
  root=$(mktemp -d)
  prepare_root "$root"
  chmod 644 "$root/vapid-env.sh"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  chmod 755 "$root/vapid-env.sh"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_state_validate
    host_restore_transaction
  ' _ "$UPDATE"
  mode=$(stat_mode_octal "$root/vapid-env.sh")
  [[ "$mode" == 644 ]] || fail "restore must apply manifest mode 0644 for vapid-env.sh (got $mode)"
  mode=$(stat_mode_octal "$root/host-setup-state/lkg/files/3")
  [[ "$mode" == 644 ]] || fail "lkg snapshot must retain vapid mode 0644 (got $mode)"
  rm -rf "$root"
}

test_guard_rejects_missing_pantry_update_path_unit() {
  local root stage rc
  root=$(mktemp -d)
  prepare_root "$root"
  stage="$root/stage"
  stage_host_bundle_for_subset "$stage" 1
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_state_validate
    rc=0
    host_guard_validate "'"$stage"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "guard must reject bundle missing pantry-update.path"
  rm -rf "$root"
}

test_guard_rejects_frozen_unit_mode_only_difference() {
  local root stage rc
  root=$(mktemp -d)
  prepare_root "$root"
  stage="$root/stage"
  stage_host_bundle_for_subset "$stage"
  chmod 644 "$root/systemd/pantry-update.service"
  chmod 600 "$stage/systemd/pantry-update.service"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_guard_validate "'"$stage"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "guard must reject mode-only difference on frozen unit"
  rm -rf "$root"
}

test_subset_validate_rejects_missing_path_unit() {
  local root stage work rc
  root=$(mktemp -d)
  prepare_root "$root"
  stage="$root/stage"
  stage_host_bundle_for_subset "$stage" 1
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_subset_validate "'"$stage"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "subset validate must reject missing pantry-update.path"
  rm -rf "$root" "$work"
}

test_subset_validate_rejects_bad_pinned_service_fields() {
  local root stage work rc
  root=$(mktemp -d)
  prepare_root "$root"
  stage="$root/stage"
  stage_host_bundle_for_subset "$stage"
  sed -i 's|ExecStart=/opt/pantry/systemd/pantry-update.sh|ExecStart=/bin/false|' \
    "$stage/systemd/pantry-update.service"
  work=$(mktemp -d)
  make_bin "$work/bin"
  set +e
  PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_subset_validate "'"$stage"'" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "subset validate must reject bad ExecStart pin"
  rm -rf "$root" "$work"
}

test_host_state_validate_rejects_symlink_lkg_child() {
  local root rc target
  root=$(mktemp -d)
  prepare_root "$root"
  target=$(mktemp -d)
  mkdir -p "$root/host-setup-state"
  write_lkg_snapshot "$root"
  rm -rf "$root/host-setup-state/lkg"
  ln -s "$target" "$root/host-setup-state/lkg"
  write_clean_control "$root"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_state_validate || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "host_state_validate must reject symlink lkg child"
  rm -rf "$root" "$target"
}

test_host_state_validate_rejects_control_version_mismatch() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  mkdir -p "$root/host-setup-state"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  sed -i 's/^version=1/version=2/' "$root/host-setup-state/control"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_state_validate || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "host_state_validate must reject unsupported control version"
  rm -rf "$root"
}

test_host_state_validate_rejects_truncated_control_file() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  mkdir -p "$root/host-setup-state/lkg/files"
  printf 'version=1\nphase=clean\n' >"$root/host-setup-state/control"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_state_validate || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "host_state_validate must reject truncated control"
  rm -rf "$root"
}

test_apply_mv_failure_preserves_lkg_and_candidate_snapshots() {
  local root work rc before
  root=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  printf '\n# mv-fail-marker\n' >>"$root/host-setup-state/candidate/files/1"
  before=$(cat "$root/publish-mode.sh")
  set +e
  PANTRY_HARNESS_MV_FAIL_DEST=publish-mode.sh PATH="$work/bin:$PATH" \
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_state_validate
    rc=0
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "mv failure must fail apply"
  [[ -f "$root/host-setup-state/lkg/manifest" && -f "$root/host-setup-state/candidate/manifest" ]] \
    || fail "mv failure must not destroy lkg or candidate snapshots"
  [[ "$(cat "$root/publish-mode.sh")" == "$before" ]] \
    || fail "mv failure must not replace publish-mode on disk"
  rm -rf "$root" "$work"
}

test_apply_cp_failure_fails_without_touching_installed_targets() {
  local root work rc before
  root=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  printf '\n# cp-fail-marker\n' >>"$root/host-setup-state/candidate/files/2"
  before=$(cat "$root/runtime-setup.sh")
  set +e
  PANTRY_HARNESS_CP_FAIL=runtime-setup.sh PATH="$work/bin:$PATH" \
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "cp failure must fail apply"
  [[ "$(cat "$root/runtime-setup.sh")" == "$before" ]] \
    || fail "cp failure must leave prior runtime-setup.sh bytes"
  [[ -f "$root/host-setup-state/candidate/files/2" ]] || fail "candidate snapshot must remain"
  rm -rf "$root" "$work"
}

test_apply_permission_chmod_failure_fails_closed() {
  local root work rc before
  root=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  printf '\n# chmod-fail-marker\n' >>"$root/host-setup-state/candidate/files/1"
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    host_manifest_build_installed "'"$TEST_OTHER_REV"'" "$PANTRY_DIR/host-setup-state/candidate/manifest"
  ' _ "$UPDATE"
  set +e
  before=$(cat "$root/publish-mode.sh")
  PANTRY_HARNESS_CHMOD_FAIL=publish-mode.sh PATH="$work/bin:$PATH" \
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    rc=0
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate" || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "chmod failure must fail apply closed"
  [[ "$(cat "$root/publish-mode.sh")" == "$before" ]] \
    || fail "chmod failure must leave prior publish-mode.sh bytes"
  rm -rf "$root" "$work"
}

test_snapshot_loss_blocks_pending_recovery() {
  local root rc
  root=$(mktemp -d)
  prepare_root "$root"
  write_lkg_snapshot "$root"
  {
    printf 'version=1\nphase=applying\noriginal_reason=interrupted\n'
    printf 'committed_revision=%s\n' "$TEST_REV"
    printf 'target_revision=%s\n' "$TEST_OTHER_REV"
    printf 'previous_manifest_sha256=none\n'
    printf 'candidate_manifest_sha256=none\n'
    printf 'failed_target_sha=none\n'
  } >"$root/host-setup-state/control"
  truncate -s 0 "$root/host-setup-state/lkg/files/1"
  set +e
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    HOST_STATE_INITIALIZED=1
    HOST_STATE_BLOCKED=0
    rc=0
    host_recover_pending || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "recovery must fail when lkg snapshot is damaged"
  rm -rf "$root"
}

test_control_publish_rename_failure_leaves_prior_control() {
  local root work before rc
  root=$(mktemp -d)
  work=$(mktemp -d)
  make_bin "$work/bin"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  before=$(cat "$root/host-setup-state/control")
  set +e
  PANTRY_HARNESS_CONTROL_MV_FAIL=1 PATH="$work/bin:$PATH" \
  PANTRY_DIR="$root" bash -c '
    set -euo pipefail
    source "$1"
    HOST_CTRL_PHASE=prepared
    HOST_CTRL_TARGET="'"$TEST_REV"'"
    rc=0
    host_control_publish || rc=$?
    exit "$rc"
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "control publish rename failure must return non-zero"
  [[ "$(cat "$root/host-setup-state/control")" == "$before" ]] \
    || fail "rename failure must keep the previous control file"
  rm -rf "$root" "$work"
}

test_removed_pantry_test_env_hooks_are_inert_on_production_paths() {
  # shellcheck disable=SC2016
  local root work stage state rc before
  local bash_count analyze_count health_curl_count compare_count real_bash
  root=$(mktemp -d)
  work=$(mktemp -d)
  stage=$(mktemp -d)
  state=$(mktemp -d)
  bash_count=$(mktemp)
  analyze_count=$(mktemp)
  health_curl_count=$(mktemp)
  compare_count=$(mktemp)
  printf '0' >"$bash_count"
  printf '0' >"$analyze_count"
  printf '0' >"$health_curl_count"
  printf '0' >"$compare_count"
  make_bin "$work/bin" 1
  real_bash=/bin/bash
  [[ -x "$real_bash" ]] || real_bash=/usr/bin/bash
  cat > "$work/bin/bash" << EOF
#!$real_bash
if [[ "\${1:-}" == -n && -n "\${STUB_BASH_N_COUNT_FILE:-}" ]]; then
  n=\$(<"\$STUB_BASH_N_COUNT_FILE")
  n=\$((n + 1))
  printf '%s' "\$n" >"\$STUB_BASH_N_COUNT_FILE"
fi
exec $real_bash "\$@"
EOF
  cat > "$work/bin/curl" << 'EOF'
#!/usr/bin/env bash
url=""
for arg in "$@"; do
  case "$arg" in
    http://*|https://*) url=$arg ;;
  esac
done
if [[ -n "${STUB_CURL_COUNT_FILE:-}" ]]; then
  n=0
  [[ -f "$STUB_CURL_COUNT_FILE" ]] && n=$(<"$STUB_CURL_COUNT_FILE")
  n=$((n + 1))
  printf '%s' "$n" >"$STUB_CURL_COUNT_FILE"
fi
if [[ "$url" == *api.github.com/repos/Rhionin/stockbot/compare/* ]]; then
  if [[ -n "${STUB_GITHUB_COMPARE_COUNT_FILE:-}" ]]; then
    n=0
    [[ -f "$STUB_GITHUB_COMPARE_COUNT_FILE" ]] && n=$(<"$STUB_GITHUB_COMPARE_COUNT_FILE")
    n=$((n + 1))
    printf '%s' "$n" >"$STUB_GITHUB_COMPARE_COUNT_FILE"
  fi
  case "${PANTRY_HARNESS_GITHUB_COMPARE_STATUS:-${STUB_GITHUB_COMPARE_STATUS:-diverged}}" in
    unreachable) exit 22 ;;
    diverged)
      printf '{"status":"diverged","files":[{"filename":"x","status":"modified"}]}'
      exit 0
      ;;
    *)
      printf '{"status":"bogus","files":[]}'
      exit 0
      ;;
  esac
fi
exit 1
EOF
  chmod +x "$work/bin/bash" "$work/bin/curl"
  prepare_root "$root"
  write_lkg_snapshot "$root"
  write_clean_control "$root"
  write_deploy_state_dir "$state"
  stage_host_bundle_for_subset "$stage"
  printf '\nif [[\n' >>"$stage/publish-mode.sh"
  set +e
  PANTRY_DIR="$root" PANTRY_TEST_SKIP_HEALTH=1 PATH="$work/bin:$PATH" bash -c '
    set -euo pipefail
    source "$1"
    host_txn_health_validate /tmp/x && exit 9
    exit 0
  ' _ "$UPDATE" 2>/dev/null
  rc=$?
  set -e
  [[ "$rc" -eq 0 ]] || fail "PANTRY_TEST_SKIP_HEALTH must not bypass subset health (rc=$rc)"
  run_inert_subset_bash_n() {
    # shellcheck disable=SC2016
    local tag="$1"
    printf '0' >"$bash_count"
    rm -f "$work/subset-bash.err"
    set +e
    case "$tag" in
      native)
        # shellcheck disable=SC2016
        STUB_BASH_N_COUNT_FILE="$bash_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-bash.err"
        ' _ "$UPDATE"
        ;;
      zero)
        # shellcheck disable=SC2016
        PANTRY_TEST_RUN_BOUNDED_RC=0 STUB_BASH_N_COUNT_FILE="$bash_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-bash.err"
        ' _ "$UPDATE"
        ;;
      empty)
        # shellcheck disable=SC2016
        env PANTRY_TEST_RUN_BOUNDED_RC= STUB_BASH_N_COUNT_FILE="$bash_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-bash.err"
        ' _ "$UPDATE"
        ;;
    esac
    rc=$?
    set -e
    [[ "$rc" -ne 0 ]] \
      || fail "PANTRY_TEST_RUN_BOUNDED_RC must not bypass bash -n ($tag rc=$rc)"
    grep -q 'failed bash -n for publish-mode.sh' "$work/subset-bash.err" \
      || fail "broken subset must surface bash -n failure ($tag)"
    [[ "$(<"$bash_count")" -ge 1 ]] \
      || fail "bash -n must run ($tag)"
  }
  run_inert_subset_bash_n native
  run_inert_subset_bash_n zero
  run_inert_subset_bash_n empty
  stage_host_bundle_for_subset "$stage"
  run_inert_subset_systemd() {
    # shellcheck disable=SC2016
    local tag="$1"
    printf '0' >"$analyze_count"
    rm -f "$work/subset-analyze.err"
    set +e
    case "$tag" in
      native)
        # shellcheck disable=SC2016
        STUB_SYSTEMD_ANALYZE_COUNT_FILE="$analyze_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-analyze.err"
        ' _ "$UPDATE"
        ;;
      zero)
        # shellcheck disable=SC2016
        PANTRY_TEST_RUN_BOUNDED_RC=0 STUB_SYSTEMD_ANALYZE_COUNT_FILE="$analyze_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-analyze.err"
        ' _ "$UPDATE"
        ;;
      empty)
        # shellcheck disable=SC2016
        env PANTRY_TEST_RUN_BOUNDED_RC= STUB_SYSTEMD_ANALYZE_COUNT_FILE="$analyze_count" PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          host_subset_validate "'"$stage"'" 2>"'"$work"'/subset-analyze.err"
        ' _ "$UPDATE"
        ;;
    esac
    rc=$?
    set -e
    [[ "$rc" -ne 0 ]] \
      || fail "PANTRY_TEST_RUN_BOUNDED_RC must not bypass systemd-analyze ($tag rc=$rc)"
    grep -q 'failed systemd-analyze verify' "$work/subset-analyze.err" \
      || fail "systemd-analyze failure must surface ($tag)"
    [[ "$(<"$analyze_count")" -ge 1 ]] \
      || fail "systemd-analyze stub must run ($tag)"
  }
  run_inert_subset_systemd native
  run_inert_subset_systemd zero
  run_inert_subset_systemd empty
  run_inert_health_curl() {
    # shellcheck disable=SC2016
    local tag="$1"
    printf '0' >"$health_curl_count"
    set +e
    case "$tag" in
      native)
        # shellcheck disable=SC2016
        STUB_CURL_COUNT_FILE="$health_curl_count" STUB_IMAGE_REVISION="$TEST_REV" STUB_IMAGE_ID=sha256:deadbeef \
          PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
          host_txn_health_validate "'"$state"'" && exit 9
          exit 0
        ' _ "$UPDATE" 2>/dev/null
        ;;
      zero)
        # shellcheck disable=SC2016
        PANTRY_TEST_RUN_BOUNDED_RC=0 STUB_CURL_COUNT_FILE="$health_curl_count" STUB_IMAGE_REVISION="$TEST_REV" STUB_IMAGE_ID=sha256:deadbeef \
          PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
          host_txn_health_validate "'"$state"'" && exit 9
          exit 0
        ' _ "$UPDATE" 2>/dev/null
        ;;
      empty)
        # shellcheck disable=SC2016
        env PANTRY_TEST_RUN_BOUNDED_RC= STUB_CURL_COUNT_FILE="$health_curl_count" STUB_IMAGE_REVISION="$TEST_REV" STUB_IMAGE_ID=sha256:deadbeef \
          PANTRY_DIR="$root" PATH="$work/bin:$PATH" /bin/bash -c '
          set -euo pipefail
          source "$1"
          compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
          host_txn_health_validate "'"$state"'" && exit 9
          exit 0
        ' _ "$UPDATE" 2>/dev/null
        ;;
    esac
    rc=$?
    set -e
    [[ "$rc" -eq 0 ]] \
      || fail "health validate must fail closed, not exit $rc ($tag)"
    [[ "$(<"$health_curl_count")" -ge 1 ]] \
      || fail "health curl stub must run ($tag)"
  }
  run_inert_health_curl native
  run_inert_health_curl zero
  run_inert_health_curl empty
  for compare_mode in ahead identical; do
    printf '0' >"$compare_count"
    set +e
    PANTRY_TEST_GITHUB_COMPARE_STATUS="$compare_mode" \
      PANTRY_HARNESS_GITHUB_COMPARE_STATUS=diverged \
      STUB_GITHUB_COMPARE_COUNT_FILE="$compare_count" \
      STUB_IMAGE_REVISION="$TEST_REV" \
      STUB_IMAGE_ID=sha256:deadbeef \
      STUB_REPO_DIGEST_LINE=ghcr.io/rhionin/pantry@sha256:deadbeef \
      STUB_RUNNING_ROW_DIGEST=sha256:deadbeef \
      STUB_RUNNING_IMAGE_ID=sha256:deadbeef \
      PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
      set -euo pipefail
      source "$1"
      rc=0
      host_bundle_revision_on_master "'"$TEST_REV"'" || rc=$?
      [[ "$rc" -ne 0 ]]
    ' _ "$UPDATE" 2>/dev/null
    rc=$?
    set -e
    [[ "$rc" -eq 0 ]] \
      || fail "PANTRY_TEST_GITHUB_COMPARE_STATUS=$compare_mode must not bypass compare (on_master rc=$rc)"
    [[ "$(<"$compare_count")" -ge 1 ]] \
      || fail "compare curl stub must run with PANTRY_TEST_GITHUB_COMPARE_STATUS=$compare_mode"
    printf '0' >"$compare_count"
    set +e
    PANTRY_TEST_GITHUB_COMPARE_STATUS="$compare_mode" \
      PANTRY_HARNESS_GITHUB_COMPARE_STATUS=diverged \
      STUB_GITHUB_COMPARE_COUNT_FILE="$compare_count" \
      STUB_IMAGE_REVISION="$TEST_REV" \
      STUB_IMAGE_ID=sha256:deadbeef \
      STUB_REPO_DIGEST_LINE=ghcr.io/rhionin/pantry@sha256:deadbeef \
      STUB_RUNNING_ROW_DIGEST=sha256:deadbeef \
      STUB_RUNNING_IMAGE_ID=sha256:deadbeef \
      PANTRY_DIR="$root" PATH="$work/bin:$PATH" bash -c '
      set -euo pipefail
      source "$1"
      compose=(docker compose --project-directory "$PANTRY_DIR" -f "$PANTRY_DIR/docker-compose.yml")
      rc=0
      host_revision_allowed "'"$state"'" || rc=$?
      [[ "$rc" -ne 0 ]]
    ' _ "$UPDATE" 2>/dev/null
    rc=$?
    set -e
    [[ "$rc" -eq 0 ]] \
      || fail "PANTRY_TEST_GITHUB_COMPARE_STATUS=$compare_mode must not bypass host_revision_allowed (rc=$rc)"
    [[ "$(<"$compare_count")" -ge 1 ]] \
      || fail "compare curl must run for host_revision_allowed with $compare_mode"
  done
  mkdir -p "$root/host-setup-state/candidate/files"
  for id in 1 2 3 4; do
    cp "$root/host-setup-state/lkg/files/$id" "$root/host-setup-state/candidate/files/$id"
  done
  cp "$root/host-setup-state/lkg/manifest" "$root/host-setup-state/candidate/manifest"
  before=$(cat "$root/publish-mode.sh")
  printf '\n# inert-hook-marker\n' >>"$root/host-setup-state/candidate/files/1"
  PANTRY_DIR="$root" \
    PANTRY_TEST_MV_FAIL_DEST=publish-mode.sh \
    PANTRY_TEST_CP_FAIL=runtime-setup.sh \
    PANTRY_TEST_CHMOD_FAIL=publish-mode.sh \
    PANTRY_TEST_CONTROL_MV_FAIL=1 \
    PANTRY_TEST_HOLD_AT=replace-2 \
    PANTRY_TEST_LIVE_SIGNAL=1 \
    PANTRY_TEST_TXN_START_ADJUST=9999 \
    bash -c '
    set -euo pipefail
    source "$1"
    host_apply_transaction "$PANTRY_DIR/host-setup-state/candidate"
    HOST_CTRL_PHASE=prepared
    HOST_CTRL_TARGET="'"$TEST_REV"'"
    host_control_publish
  ' _ "$UPDATE"
  grep -q 'inert-hook-marker' "$root/publish-mode.sh" \
    || fail "removed mv/cp/chmod/control hooks must not block install"
  [[ "$(cat "$root/publish-mode.sh")" != "$before" ]] \
    || fail "removed install fault hooks must apply candidate bytes"
  rm -f "$bash_count" "$analyze_count" "$health_curl_count" "$compare_count"
  rm -rf "$root" "$work" "$stage" "$state"
}

test_live_signal_term_during_target_replace_boundary_converges() {
  local root work stage rc coord marker tries
  root=$(mktemp -d)
  prepare_root "$root"
  printf 'PANTRY_AUTO_SETUP=on\nBACKUP_BEFORE_DEPLOY=off\n' >>"$root/.env"
  init_initialized_host_subset_state "$root" "$TEST_OTHER_REV"
  work=$(mktemp -d)
  make_bin "$work/bin"
  make_bin_deploy_stubs "$work/bin"
  stage="$work/replace-bundle"
  stage_host_bundle_for_subset "$stage"
  printf '\n# replace-boundary-marker\n' >>"$stage/runtime-setup.sh"
  write_host_images "$root/images.tsv" \
    sha256:runpantry ghcr.io/rhionin/pantry@sha256:runpantry \
    sha256:newpantry ghcr.io/rhionin/pantry@sha256:newpantry \
    "$TEST_OTHER_REV"
  marker="$work/replace-boundary.hit"
  set +e
  STUB_HOST_BUNDLE_CP="$stage" \
    STUB_BUILD_BODY="{\"commit\":\"$TEST_OTHER_REV\"}" \
    STUB_IMAGES="$root/images.tsv" \
    PANTRY_HARNESS_MV_HOLD=runtime-setup.sh \
    PANTRY_HARNESS_REPLACE_BOUNDARY_MARKER="$marker" \
    STUB_GITHUB_COMPARE_STATUS=ahead \
    PANTRY_DIR="$root" PANTRY_SETUP_SKIP_ROOT=1 \
    PANTRY_UPDATE_HEALTH_TIMEOUT=0 PANTRY_UPDATE_SETTLE_SECONDS=0 \
    PATH="$work/bin:$PATH" \
    bash "$root/systemd/pantry-update.sh" >"$work/out" 2>&1 &
  coord=$!
  tries=0
  while [[ ! -f "$marker" && "$tries" -lt 400 ]]; do
    sleep 0.1
    tries=$((tries + 1))
  done
  [[ -f "$marker" ]] || fail "replace boundary must be reached (out=$(cat "$work/out"))"
  kill -TERM "$coord" 2>/dev/null || true
  sleep 0.15
  kill -KILL "$coord" 2>/dev/null || true
  pkill -P "$coord" 2>/dev/null || true
  wait "$coord" 2>/dev/null || true
  set -e
  [[ -f "$marker" ]] || fail "replace boundary marker missing after interrupt"
  live_signal_fresh_entries_converge "$root" "$work" \
    || fail "replace-boundary interrupt must converge host scripts to lkg"
  cmp -s "$root/host-setup-state/lkg/files/2" "$root/runtime-setup.sh" \
    || fail "replace-boundary interrupt must converge runtime-setup to lkg"
  phase=$(awk -F= '$1=="phase"{print $2;exit}' "$root/host-setup-state/control")
  [[ "$phase" == clean || "$phase" == recovered ]] \
    || fail "replace-boundary interrupt must converge control (phase=$phase)"
  grep -q 'replace-boundary-marker' "$root/runtime-setup.sh" \
    && fail "replace-boundary interrupt must not leave candidate bytes on disk"
  rm -rf "$root" "$work"
}

host_setup_init_allowlist_gate_repo() {
  local repo="$1"
  git -C "$repo" init -q
  git -C "$repo" config user.email 'gate@test'
  git -C "$repo" config user.name 'gate'
  mkdir -p "$repo/frontend/src/components/queue"
  mkdir -p "$repo/deploy/systemd" "$repo/.github/workflows"
  echo seed >"$repo/README.md"
  : >"$repo/deploy/systemd/pantry-update.sh"
  : >"$repo/deploy/host_setup_transaction_test.sh"
  : >"$repo/deploy/pantry_update_test.sh"
  : >"$repo/.github/workflows/ci.yml"
  echo seed >"$repo/deploy/README.md"
  git -C "$repo" add -A
  git -C "$repo" commit -qm seed
  git -C "$repo" branch -M master
}

test_pr_allowlist_gate_skips_unrelated_only_diff() {
  local repo out
  repo=$(mktemp -d)
  host_setup_init_allowlist_gate_repo "$repo"
  git -C "$repo" checkout -q -b pr-575
  echo '// test' >"$repo/frontend/src/components/queue/ScanEntryCard.issue569.test.tsx"
  git -C "$repo" add -A
  git -C "$repo" commit -qm 'frontend only'
  out=$(HOST_SETUP_ALLOWLIST_CHECK=1 host_setup_pr_allowlist_gate "$repo" 2>&1) \
    || { rm -rf "$repo"; fail "unrelated-only diff must pass gate"; }
  grep -q 'skipped: no host-setup paths changed' <<<"$out" \
    || fail "unrelated-only diff must skip allowlist gate (out=$out)"
  rm -rf "$repo"
}

test_pr_allowlist_gate_skips_ci_and_firmware_diff() {
  local repo out
  repo=$(mktemp -d)
  host_setup_init_allowlist_gate_repo "$repo"
  git -C "$repo" checkout -q -b pr-firmware
  echo '# firmware job' >>"$repo/.github/workflows/ci.yml"
  mkdir -p "$repo/firmware"
  echo firmware >"$repo/firmware/README.md"
  git -C "$repo" add -A
  git -C "$repo" commit -qm 'firmware CI'
  out=$(HOST_SETUP_ALLOWLIST_CHECK=1 host_setup_pr_allowlist_gate "$repo" 2>&1) \
    || { rm -rf "$repo"; fail "CI and firmware-only diff must pass gate"; }
  grep -q 'skipped: no host-setup paths changed' <<<"$out" \
    || fail "CI and firmware-only diff must skip allowlist gate (out=$out)"
  rm -rf "$repo"
}

test_pr_allowlist_gate_rejects_setup_plus_foreign_file() {
  local repo rc
  repo=$(mktemp -d)
  host_setup_init_allowlist_gate_repo "$repo"
  git -C "$repo" checkout -q -b pr-mixed
  echo doc >>"$repo/deploy/README.md"
  echo '// test' >"$repo/frontend/src/components/queue/foo.test.tsx"
  git -C "$repo" add -A
  git -C "$repo" commit -qm 'setup plus foreign'
  set +e
  ( HOST_SETUP_ALLOWLIST_CHECK=1 host_setup_pr_allowlist_gate "$repo" ) >/dev/null 2>&1
  rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "setup plus foreign file must fail gate"
  rm -rf "$repo"
}

test_pr_allowlist_gate_accepts_setup_only_diff() {
  local repo
  repo=$(mktemp -d)
  host_setup_init_allowlist_gate_repo "$repo"
  git -C "$repo" checkout -q -b pr-setup
  echo doc >>"$repo/deploy/README.md"
  git -C "$repo" add -A
  git -C "$repo" commit -qm 'setup only'
  HOST_SETUP_ALLOWLIST_CHECK=1 host_setup_pr_allowlist_gate "$repo" >/dev/null \
    || { rm -rf "$repo"; fail "setup-only diff must pass gate"; }
  rm -rf "$repo"
}

for fn in \
  pr_allowlist_gate_skips_unrelated_only_diff \
  pr_allowlist_gate_skips_ci_and_firmware_diff \
  pr_allowlist_gate_rejects_setup_plus_foreign_file \
  pr_allowlist_gate_accepts_setup_only_diff \
  entry_order_recovery_before_publish_mode_sources_and_flags \
  pending_recovery_exits_nonzero_before_image_work \
  invalid_flag_matrix_pantry_host_refresh_invalid \
  invalid_flag_matrix_either_invalid_wins_over_valid_other \
  pantry_auto_setup_env_beats_dot_env \
  flag_matrix_both_off_valid \
  guard_rejects_coordinator_change_whole_bundle \
  idempotent_restore_converges_manifest_driven \
  interrupted_restore_second_pass_converges \
  initialized_auto_off_freezes_no_legacy_bypass \
  retention_before_prepared_blocks_promotion_with_prior \
  uninitialized_auto_on_refuses_legacy_refresh \
  corrupt_state_blocks_whole_updater \
  apply_failure_mid_apply_aborts_to_recovered \
  validation_failure_before_prepared_write \
  health_failure_after_apply \
  health_ok_post_apply_validation_mismatch_fails \
  interrupt_marker_prepared_via_pantry_test_interrupt_at \
  interrupt_marker_pending_recovery \
  manifest_parse_rejects_unknown_lines \
  host_seed_refused_without_test_allow_manual_seed \
  coordinator_temp_prefix_host_txn_v1 \
  protected_byte_and_mode_invariance_vs_frozen_base \
  sigkill_simulation_second_entry_recovers_pending \
  ancestry_unreachable_defers_without_fatal \
  ancestry_not_on_master_refuses_without_poison \
  mixed_version_four_script_entry_recovery \
  interrupt_marker_committing_phase \
  invalid_flag_matrix_pantry_auto_setup_invalid \
  deploy_lock_uses_real_flock_serialization \
  failed_target_sha_blocks_same_revision_retry \
  failed_target_sha_permits_different_candidate_revision \
  failed_target_sha_subset_refresh_refuses_same_image_revision \
  pantry_test_skip_bundle_provenance_does_not_bypass_production_script \
  acquire_deploy_lock_does_not_mkdir_deploy_trigger \
  recovered_phase_normalizes_on_entry_and_continues \
  pantry_auto_setup_quoted_in_dot_env_is_invalid \
  pantry_auto_setup_duplicate_dot_env_keys_are_invalid \
  uninitialized_quoted_auto_setup_blocks_legacy_refresh_on_entry \
  systemd_analyze_verify_failure_blocks_subset_validate \
  time_budget_before_commit_restores_lkg_not_clean \
  restore_preserves_vapid_env_manifest_mode_0644 \
  guard_rejects_missing_pantry_update_path_unit \
  guard_rejects_frozen_unit_mode_only_difference \
  subset_validate_rejects_missing_path_unit \
  subset_validate_rejects_bad_pinned_service_fields \
  host_state_validate_rejects_symlink_lkg_child \
  host_state_validate_rejects_control_version_mismatch \
  host_state_validate_rejects_truncated_control_file \
  apply_mv_failure_preserves_lkg_and_candidate_snapshots \
  apply_cp_failure_fails_without_touching_installed_targets \
  apply_permission_chmod_failure_fails_closed \
  snapshot_loss_blocks_pending_recovery \
  control_publish_rename_failure_leaves_prior_control \
  removed_pantry_test_env_hooks_are_inert_on_production_paths \
  live_signal_term_during_target_replace_boundary_converges \
  host_run_bounded_reaps_grandchild_ignoring_term \
  live_signal_term_during_applying_recovery_converges \
  live_signal_int_during_applying_recovery_converges \
  live_signal_term_during_committing_recovery_converges \
  live_signal_int_during_committing_recovery_converges
do
  run_case "$fn" "test_$fn"
done

echo "host_setup_transaction_test ok (${#TEST_CASES[@]} passed)"
printf 'passed:\n' >&2
printf '  %s\n' "${TEST_CASES[@]}" >&2
