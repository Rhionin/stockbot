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
# Exercise the same two encrypted transfers as the manual workflow with
# different recipients and a real signature.
export RUNNER_TEMP="$work/runner"
mkdir -p "$RUNNER_TEMP"
transport=android-shell/scripts/play-artifact.sh
bash "$transport" install
keygen="$RUNNER_TEMP/stockbot-age/age-keygen"
"$keygen" -o "$work/build.agekey"
"$keygen" -o "$work/owner.agekey"
bash "$transport" encrypt "$("$keygen" -y "$work/build.agekey")" "$work/unsigned.jar"
bash "$transport" decrypt "$work/build.agekey" "$work/unsigned.jar.age" "$work/input.jar"
cmp "$work/unsigned.jar" "$work/input.jar"
jarsigner -keystore "$work/test.p12" -storepass test-only -signedjar "$work/manual.jar" "$work/input.jar" upload
bash "$transport" encrypt "$("$keygen" -y "$work/owner.agekey")" "$work/manual.jar"
if bash "$transport" decrypt "$work/build.agekey" "$work/manual.jar.age" "$work/wrong.jar"; then
  echo 'Build transport key unexpectedly decrypted the manual deliverable.' >&2
  exit 1
fi
bash "$transport" decrypt "$work/owner.agekey" "$work/manual.jar.age" "$work/delivered.jar"
cmp "$work/manual.jar" "$work/delivered.jar"
"${check[@]}" "$work/delivered.jar" "$(fingerprint upload)"
printf 'unsigned addition' > "$work/extra"
jar --update --file "$work/signed.jar" -C "$work" extra
if "${check[@]}" "$work/signed.jar" "$(fingerprint upload)"; then
  echo 'A valid bundle with an unsigned addition unexpectedly verified.' >&2
  exit 1
fi
