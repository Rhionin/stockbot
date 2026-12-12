#!/usr/bin/env bash
set -euo pipefail
script=android-shell/scripts/play-artifact.sh
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
bash "$script" install
keygen="$RUNNER_TEMP/stockbot-age/age-keygen"
"$keygen" -o "$work/key"
"$keygen" -o "$work/other"
printf 'unsigned bundle containing Firebase configuration' > "$work/stockbot.aab"
bash "$script" encrypt "$("$keygen" -y "$work/key")" "$work/stockbot.aab"
test -s "$work/stockbot.aab.age"
if LC_ALL=C rg -F 'unsigned bundle containing Firebase configuration' "$work/stockbot.aab.age"; then
  echo 'The bundle payload appeared in the encrypted artifact.' >&2
  exit 1
fi
if bash "$script" decrypt "$work/other" "$work/stockbot.aab.age" "$work/wrong.aab"; then
  echo 'An unrelated key decrypted the bundle.' >&2
  exit 1
fi
bash "$script" decrypt "$work/key" "$work/stockbot.aab.age" "$work/opened.aab"
cmp "$work/stockbot.aab" "$work/opened.aab"
