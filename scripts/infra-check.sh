#!/usr/bin/env bash
# Checks the OpenTofu config under infra/cloudflare: format, validate, and the
# mocked-provider tests. Needs `tofu` on PATH; no Cloudflare credentials.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root/infra/cloudflare"

tofu fmt -check -recursive
tofu init -backend=false -input=false
tofu validate
(cd modules/dns && tofu init -backend=false -input=false && tofu test)
