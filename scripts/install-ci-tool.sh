#!/usr/bin/env bash
# Install flyctl or tofu from its GitHub release on a Linux x86_64 runner.
# Each download is checked against the sha256 pinned below and nothing is
# installed on a mismatch. To bump a tool, change the version and take the new
# sha256 from the release's checksum file.
#
# Usage: scripts/install-ci-tool.sh flyctl|tofu
# Installs into $INSTALL_DIR (default ~/.local/bin) and, when $GITHUB_PATH is
# set, adds that directory to the job's PATH.

set -euo pipefail

FLYCTL_VERSION=0.5.35
FLYCTL_SHA256=7827114d49d24f76ddc1c2cfd41cf84e93c2a3e3c74607aea171efd9cd364992
# infra/cloudflare/versions.tf requires ~> 1.10.0.
TOFU_VERSION=1.10.9
TOFU_SHA256=40c9743977873a6d0ca4f273914588a20fb923c015deb6c4fe36f65575ee2b1c

tool="${1:-}"
case "$tool" in
  flyctl)
    url="https://github.com/superfly/flyctl/releases/download/v${FLYCTL_VERSION}/flyctl_${FLYCTL_VERSION}_Linux_x86_64.tar.gz"
    sha256="$FLYCTL_SHA256"
    ;;
  tofu)
    url="https://github.com/opentofu/opentofu/releases/download/v${TOFU_VERSION}/tofu_${TOFU_VERSION}_linux_amd64.tar.gz"
    sha256="$TOFU_SHA256"
    ;;
  *)
    echo "Usage: $0 flyctl|tofu" >&2
    exit 2
    ;;
esac

dest="${INSTALL_DIR:-$HOME/.local/bin}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
  --retry 3 -o "$work/archive.tar.gz" "$url"

if ! printf '%s  %s\n' "$sha256" "$work/archive.tar.gz" | sha256sum --check --status; then
  echo "The ${tool} download does not match its pinned checksum; not installing it." >&2
  exit 1
fi

tar -xzf "$work/archive.tar.gz" -C "$work" "$tool"
mkdir -p "$dest"
install -m 0755 "$work/$tool" "$dest/$tool"
if [ -n "${GITHUB_PATH:-}" ]; then
  printf '%s\n' "$dest" >> "$GITHUB_PATH"
fi
echo "Installed ${tool} from the pinned release."
