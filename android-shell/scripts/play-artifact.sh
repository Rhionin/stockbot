#!/usr/bin/env bash
set -euo pipefail
binary="${RUNNER_TEMP:?}/stockbot-age/age"
case "${1:-}" in
  install)
    home="$(dirname "$binary")"
    mkdir -p "$home"
    archive="$(mktemp)"
    trap 'rm -f -- "$archive"' EXIT
    curl --fail --location --silent --show-error \
      -o "$archive" https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz
    printf '%s  %s\n' 63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd "$archive" | sha256sum -c
    tar -xzOf "$archive" age/age > "$binary"
    tar -xzOf "$archive" age/age-keygen > "$home/age-keygen"
    chmod 755 "$binary" "$home/age-keygen"
    ;;
  encrypt)
    if [[ ! "${2:-}" =~ ^age1[0-9a-z]+$ ]]; then
      echo 'Set a native age public recipient for this bundle.' >&2
      exit 1
    fi
    "$binary" --encrypt --recipient "$2" --output "$3.age" -- "$3"
    ;;
  decrypt)
    umask 077
    "$binary" --decrypt --identity "$2" --output "$4" -- "$3"
    ;;
  *)
    exit 2
    ;;
esac
