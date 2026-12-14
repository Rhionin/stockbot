# Stockbot Android release pipeline

Stockbot uses the existing Rhionin Personal Play account and its **Internal
testing** track. First upload is manual; later Android changes on master may
publish automatically to that track and then to **production** (see
[Decisions](#decisions)). The existing debug-signed APK remains available for
sideloading.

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
| PLAY_INTERNAL_SERVICE_ACCOUNT_JSON | Secret | Publishing credential with Stockbot-only release permissions (see [Production release](#production-release)) |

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

## Production release

Once **ANDROID_PRODUCTION_AUTO_RELEASE=true** is set, a qualifying master push
that lands on internal is promoted to **production** with
`play_release.py promote`. It updates the production track to the version code
already on internal; it never uploads a second bundle. The flag is off by
default. Personal Play accounts created after November 2023 must run a 14-day
closed test with at least 12 testers before Play grants production access, so
leave the flag unset until the Console shows production as available.

Promotion is fail-closed. It refuses, before any production change, when:

- the flag is not exactly `true`;
- the run is not a push to **master** (manual dispatch never publishes);
- this run's internal upload did not succeed, or the repository **Release**
  run for the same SHA did not pass;
- Play's internal track does not hold this version code;
- production already has a newer version code (draft releases don't count).

If production already holds this version code, a rerun does nothing. Both
track names are constants in the helper; no workflow input selects them.
Release notes are the version name and short commit SHA (for example
`Stockbot 0.1.0+abcdef0 (commit abcdef0).`). The release goes out at 100%
once Play's review approves it.

### Publishing credential scope

In Play Console, open **Users and permissions**, select the publishing
service account, and under **App permissions** for **Stockbot** only (not
**Account permissions**) grant:

- **Release apps to testing tracks** (already needed for internal); and
- **Release to production, exclude devices, and use Play App Signing**.

Grant nothing at account level and no access to other apps.

TODO(D5): Play's production review may need a sign-in for a demo household.
Who owns that account, what data it holds, and how its credentials reach the
review form are undecided.

## Decisions

- **D4 (CJ, 2026-12-14):** after the first release, CI publishes to testers
  (internal) and to the public (production) on its own, behind
  **ANDROID_INTERNAL_AUTO_UPLOAD** and **ANDROID_PRODUCTION_AUTO_RELEASE**.
- **D5:** Play review login, undecided. See the TODO under
  [Production release](#production-release).
