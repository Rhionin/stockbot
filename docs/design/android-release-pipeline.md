# Stockbot Android release pipeline

Stockbot uses the existing Rhionin Personal Play account and its **Internal
testing** track. The first upload is manual. After that, CI publishes on its own,
to testers and to the public. The existing debug-signed APK remains available for
sideloading.

## Decisions (CJ, 2026-12-14)

| | Decision | What it means here |
|---|---|---|
| D1 | Testers install through **Google Play internal testing**. | The internal track is the testers' channel. |
| D2 | The app goes under CJ's **personal** Play developer account. | No D-U-N-S number is needed. Google requires personal accounts created after November 2023 to run a closed test with at least 12 testers for 14 days before they can publish to production. If CJ's account falls under that rule, public releases wait for the test. Internal testing doesn't. |
| D3 | **Google keeps the app-signing key** (Play App Signing). CI holds only a replaceable upload key, backed up in CJ's 1Password. | A lost upload key can be reset through Play Console; the app-signing key never leaves Google. |
| D4 | **Fully automatic** after the first release: CI publishes to testers and to the public on its own. | Play requires the first bundle to be uploaded by hand in Play Console (the API can't create the app's first release), so the first upload stays manual. Every later qualifying master push publishes to internal testing, then to production, without a person. Until the account has production access (see D2), CI publishes to the internal track only. |

D4 widens the pipeline beyond what's built: today, upload is hard-coded to the
internal track and the publishing credential has no production rights. The
production step, its credential scope and the Play review login it needs are
tracked as follow-up work.

## First internal upload

1. Before dispatching, configure the protected signing environment below.
   Create the upload key on any trusted machine with a JDK, back it up
   privately, and put a copy in GitHub's environment secrets. Never put the
   key or passwords in git or chat.

   ~~~sh
   keytool -genkeypair -keystore stockbot-upload.p12 -storetype PKCS12 \
     -alias stockbot-upload -keyalg RSA -keysize 2048 -validity 10000
   keytool -list -v -keystore stockbot-upload.p12 -alias stockbot-upload
   ~~~

2. Generate a separate, owner-held native
   [age](https://github.com/FiloSottile/age#installation) recipient with
   `age-keygen -o stockbot-manual-aab.agekey`. Keep the private file. Dispatch
   **Android Play internal** on **master** with only its **public** `age1...`
   recipient. GitHub builds, signs, verifies, and encrypts the signed bundle.
   This dispatch can't publish and needs no Play API credentials.
3. Download `stockbot-signed-encrypted-<version>` and decrypt its contents:

   ~~~sh
   age --decrypt --identity stockbot-manual-aab.agekey \
     --output stockbot.aab stockbot.aab.age
   ~~~

   Compare the SHA-256 of `stockbot.aab` to **Signed bundle SHA-256** in the
   workflow summary. Upload it in Play Console under **Internal testing**.
   Use Play App Signing with a Google-generated **app-signing key**; the CI
   key is only the **upload key**. Keep production untouched. The first
   Console upload registers the package and upload certificate.
4. On an authorized Android device or emulator enrolled in the internal test,
   confirm the Play build can install, sign in, register a push token, receive
   a real scan while the app is closed normally, and open the pending scan.
   The existing debug-signed app cannot upgrade in place to a differently
   signed Play build with the same package. Use a clean device/test profile
   where possible; removing the old app clears its local state. The bundle
   checks verify that Firebase and the channel are packaged, not delivery.

## Configure protected signing

Create a distinct, CI-only age recipient. Set its **public** recipient in repo
variable **ANDROID_INTERNAL_AAB_RECIPIENT**. Set its private identity in GitHub's
**stockbot-play-internal** environment, along with the signing values below.
Restrict this environment's deployment branches to **master** before adding
any secrets. Store the keystore and transport identity in a private backup.

For the first bundle, leave the publishing credential and automation flag
unset. After the first internal release and phone check succeed, configure the
testing-only publishing credential and set **ANDROID_INTERNAL_AUTO_UPLOAD=true**.
Remove the flag or set it to false to pause automatic releases.

| Environment value | Kind | Meaning |
|---|---|---|
| PLAY_AAB_AGE_IDENTITY | Secret | Private age identity for the automation-only recipient |
| PLAY_UPLOAD_KEYSTORE_B64 | Secret | Base64 of the backed-up upload keystore |
| PLAY_UPLOAD_KEYSTORE_PASSWORD | Secret | Keystore password |
| PLAY_UPLOAD_KEY_PASSWORD | Secret | Key password (same as the keystore password for PKCS12) |
| PLAY_UPLOAD_KEY_ALIAS | Variable | Upload key alias (e.g. stockbot-upload) |
| PLAY_UPLOAD_CERT_SHA256 | Variable | Upload certificate SHA-256 from keytool, with or without colons |
| PLAY_INTERNAL_SERVICE_ACCOUNT_JSON | Secret | Publishing credential with Stockbot-only testing-track permissions; no production release rights |

The build reads the existing **ANDROID_GOOGLE_SERVICES_JSON_B64** repository
secret and refuses to ship without the Firebase client for **app.stockbot**
in **stockbot-fcm**. Firebase sender credentials are not Play credentials.
Do not put any credential or keystore in git. Keep the protected environment
and use GitHub's secret UI or an already-authorized credential mechanism.

## Release gates

- Workflow dispatch on master builds and signs without publishing; qualifying master pushes opt in
  separately. PRs run helper tests without Firebase or publishing credentials.
- The build generates all default React Native architectures, validates the
  AAB with a checksum-pinned bundletool, and checks the package, version,
  launcher, non-debug status, 64-bit ABIs and packaged Firebase settings.
- Both paths upload ciphertext only. The isolated signer decrypts it with
  the protected automation identity, verifies the build digest, and removes
  plaintext after use. Its runner does not install project dependencies.
  Manual dispatch re-encrypts the verified signed output to the operator's
  recipient, never exposes the plaintext in an artifact, and doesn't use the Play API.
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
