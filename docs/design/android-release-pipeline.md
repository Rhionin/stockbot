# Stockbot Android release pipeline

Stockbot uses the existing Rhionin Personal Play account and its **Internal
testing** track. First upload is manual; later Android changes on master may
publish automatically to that track. No public rollout or Play review login is in
scope. The existing debug-signed APK remains available for sideloading.

## First internal upload

1. Merge the icon change and this workflow. On CJ's machine, generate a
   native [age](https://github.com/FiloSottile/age#installation) recipient if
   needed: `age-keygen -o stockbot-manual-aab.agekey`. Retain that private file;
   supply only its **public** `age1...` recipient when dispatching **Android
   Play internal** on **master**. Dispatch validates the Firebase-enabled AAB
   and uploads only ciphertext. It cannot sign or publish and does not need
   Play API credentials.
2. Download the encrypted artifact and decrypt the `.aab.age` locally:

   ~~~sh
   age --decrypt --identity stockbot-manual-aab.agekey \
     --output stockbot-unsigned.aab stockbot-unsigned.aab.age
   ~~~

   Compare the decrypted bundle's SHA-256 to the workflow summary. Keep the
   upload key in CJ's private backup and sign locally with the same key you
   will use for later uploads. Keep passwords out of command lines and chat:

   ~~~sh
   keytool -genkeypair -keystore stockbot-upload.p12 -storetype PKCS12 \
     -alias stockbot-upload -keyalg RSA -keysize 2048 -validity 10000
   jarsigner -keystore stockbot-upload.p12 -signedjar stockbot.aab \
     stockbot-unsigned.aab stockbot-upload
   keytool -list -v -keystore stockbot-upload.p12 -alias stockbot-upload
   ~~~

   On a machine with JDK 21, verify the signed file against the SHA-256
   **certificate** fingerprint (not the bundle hash) printed by keytool:

   ~~~sh
   java android-shell/scripts/VerifyUploadSignature.java stockbot.aab "<certificate SHA-256>"
   ~~~

3. In Play Console, use **Internal testing** for the first upload. Use Play App
   Signing with a Google-generated **app-signing key**; the local key is only
   the **upload key**. Keep production untouched. The first Console upload
   registers the package/signing setup for the API uploader.
4. On an authorized Android device or emulator enrolled in the internal test,
   confirm the Play build can install, sign in, register a push token, receive
   a real scan while the app is closed normally, and open the pending scan.
   The existing debug-signed app cannot upgrade in place to a differently
   signed Play build with the same package. Use a clean device/test profile
   where possible; removing the old app clears its local state. The bundle
   checks verify that Firebase and the channel are packaged, not delivery.

## Enable later automation

Create a second, automation-only age recipient. Store its **public** recipient
in repo variable **ANDROID_INTERNAL_AAB_RECIPIENT**. Keep the corresponding
private identity separate from the manual key and in the master-restricted
GitHub environment **stockbot-play-internal**, along with the values below.
Set repo variable **ANDROID_INTERNAL_AUTO_UPLOAD=true** only after the manual
internal release and phone check succeed; remove it or set it to false to
pause future automatic releases.

| Environment value | Kind | Meaning |
|---|---|---|
| PLAY_AAB_AGE_IDENTITY | Secret | Private age identity for the automation-only recipient |
| PLAY_UPLOAD_KEYSTORE_B64 | Secret | Base64 of the existing upload keystore, not a new key |
| PLAY_UPLOAD_KEYSTORE_PASSWORD | Secret | Keystore password |
| PLAY_UPLOAD_KEY_PASSWORD | Secret | Key password (same as the keystore password for PKCS12) |
| PLAY_UPLOAD_KEY_ALIAS | Variable | Upload key alias (e.g. stockbot-upload) |
| PLAY_UPLOAD_CERT_SHA256 | Variable | Registered upload certificate SHA-256, with or without colons |
| PLAY_INTERNAL_SERVICE_ACCOUNT_JSON | Secret | Publishing credential with Stockbot-only testing-track permissions; no production release rights |

The build reads the existing **ANDROID_GOOGLE_SERVICES_JSON_B64** repository
secret and refuses to ship without the Firebase client for **app.stockbot**
in **stockbot-fcm**. Firebase sender credentials are not Play credentials.
Do not put any credential or keystore in git. Keep the protected environment
and use GitHub's secret UI or an already-authorized credential mechanism.

## Release gates

- Workflow dispatch on master only builds; qualifying master pushes opt in
  separately. PRs run helper tests without Firebase or publishing credentials.
- The build generates all default React Native architectures, validates the
  AAB with a checksum-pinned bundletool, and checks the package, version,
  launcher, non-debug status, 64-bit ABIs and packaged Firebase settings.
- Both paths upload ciphertext only. The isolated signer decrypts it with
  the protected automation identity, verifies the build digest, and removes
  plaintext after use. Its runner does not install project dependencies.
- Automatic upload requires a successful repository **Release** run for the
  *same* master push SHA. GitHub queues up to 100 jobs without replacing a
  newer pending build when an older build arrives late. The signer checks
  for newer Android sources before waiting on CI and again before upload.
  Upload is hard-coded to **internal**; neither the branch nor the track
  can be selected by the operator.
- Version code is **10000 + the Android workflow run number**; dispatch and
  push use one counter. Version name contains the source short SHA; the run
  summary records the full SHA and artifact digest. A rerun retains its
  version code. If Play already accepted it, inspect the track and don't
  retry that version; a new dispatch (manual) or a new qualifying master
  push allocates a new code. Confirm Play has no higher historical version
  code before the first rollout.
