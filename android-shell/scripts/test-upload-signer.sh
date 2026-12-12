#!/usr/bin/env bash
set -euo pipefail
export PATH="$JAVA_HOME_21_X64/bin:$PATH"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
printf 'test bundle payload' > "$work/payload"
jar --create --file "$work/unsigned.jar" -C "$work" payload
for alias in upload other; do
  keytool -genkeypair -alias "$alias" -dname "CN=Test $alias" -keyalg RSA \
    -keysize 2048 -validity 2 -keystore "$work/test.p12" -storepass test-only
done
fingerprint() {
  keytool -exportcert -keystore "$work/test.p12" -storepass test-only -alias "$1" \
    | sha256sum | cut -d' ' -f1
}
jarsigner -keystore "$work/test.p12" -storepass test-only -signedjar "$work/signed.jar" \
  "$work/unsigned.jar" upload
check=(java android-shell/scripts/VerifyUploadSignature.java)
"${check[@]}" "$work/signed.jar" "$(fingerprint upload)"
if "${check[@]}" "$work/unsigned.jar" "$(fingerprint upload)"; then
  echo 'Unsigned bundle unexpectedly verified.' >&2
  exit 1
fi
if "${check[@]}" "$work/signed.jar" "$(fingerprint other)"; then
  echo 'Wrong signer unexpectedly verified.' >&2
  exit 1
fi
printf 'unsigned addition' > "$work/extra"
jar --update --file "$work/signed.jar" -C "$work" extra
if "${check[@]}" "$work/signed.jar" "$(fingerprint upload)"; then
  echo 'A valid bundle with an unsigned addition unexpectedly verified.' >&2
  exit 1
fi
