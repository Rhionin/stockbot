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
| D5 | Play's reviewers get a **demo household** login, set up later. | Needed before the first public (production) review, not for internal testing. |
| D6 | CJ does the one-time Play setup on 2026-12-15 after 04:00 UTC (9 PM Mountain). | Steps: [One-time setup checklist](#one-time-setup-checklist-d6). |

D4's production step is described in [Production release](#production-release):
it promotes the internal version behind **ANDROID_PRODUCTION_AUTO_RELEASE**,
off by default. The D5 demo login is needed before the first production review.

## One-time setup checklist (D6)

One short step per line. Passwords and keys go only into 1Password and GitHub's
secret boxes, never into chat, email or git. Allow about 75 minutes.

**A. On your computer**

1. Install a Java JDK (for example Temurin 21) and [age](https://github.com/FiloSottile/age#installation) (`winget install FiloSottile.age` on Windows, `brew install age` on a Mac).
2. In a terminal, make the upload key: `keytool -genkeypair -keystore stockbot-upload.p12 -storetype PKCS12 -alias stockbot-upload -keyalg RSA -keysize 2048 -validity 10000`.
3. When it asks for a password, make a strong one and save it in 1Password as "Stockbot upload key".
4. Attach `stockbot-upload.p12` to that 1Password item (this is the D3 backup).
5. Show the key's fingerprint: `keytool -list -v -keystore stockbot-upload.p12 -alias stockbot-upload`, and keep the `SHA256:` value open.
6. Make the CI's transport key: `age-keygen -o stockbot-ci.agekey`, and note the `Public key: age1...` line it prints.
7. Make your own download key: `age-keygen -o stockbot-manual-aab.agekey`, and note its `age1...` public key too.
8. Attach both `.agekey` files to the 1Password item.
9. Copy the keystore as text: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("stockbot-upload.p12")) | Set-Clipboard` in PowerShell, or `base64 -i stockbot-upload.p12 | pbcopy` on a Mac.

**B. In GitHub (repo Settings)**

10. Settings → Environments → New environment, named `stockbot-play-internal`.
11. In it, set Deployment branches to "Selected branches" and add `master`, before adding anything else.
12. Add environment secret `PLAY_UPLOAD_KEYSTORE_B64`: paste from step 9.
13. Add environment secret `PLAY_UPLOAD_KEYSTORE_PASSWORD`: the password from 1Password.
14. Add environment secret `PLAY_UPLOAD_KEY_PASSWORD`: the same password.
15. Add environment secret `PLAY_AAB_AGE_IDENTITY`: the line starting `AGE-SECRET-KEY-` from `stockbot-ci.agekey`.
16. Add environment variable `PLAY_UPLOAD_KEY_ALIAS` = `stockbot-upload`.
17. Add environment variable `PLAY_UPLOAD_CERT_SHA256` = the fingerprint from step 5.
18. Settings → Secrets and variables → Actions → Variables: add repository variable `ANDROID_INTERNAL_AAB_RECIPIENT` = the CI public key from step 6.
19. Leave `ANDROID_INTERNAL_AUTO_UPLOAD` and `PLAY_INTERNAL_SERVICE_ACCOUNT_JSON` unset tonight.

**C. Build the first bundle (about 15 minutes of waiting)**

20. Actions → **Android Play internal** → Run workflow, branch `master`, and paste your own public key from step 7.
21. When it finishes, download the `stockbot-signed-encrypted-...` artifact and unzip it.
22. Decrypt: `age --decrypt --identity stockbot-manual-aab.agekey --output stockbot.aab stockbot.aab.age`.
23. Check it: `certutil -hashfile stockbot.aab SHA256` (Windows) or `shasum -a 256 stockbot.aab` (Mac) must match "Signed bundle SHA-256" on the run's summary page.

**D. In Play Console**

24. Create app: name Stockbot, type App, Free, and accept the declarations.
25. Testing → Internal testing → Testers: create an email list with the Google accounts that will test.
26. Releases → Create new release; when asked about app signing, choose the Google-generated key (D3).
27. Upload `stockbot.aab`, then Next → Save → Start rollout to Internal testing.
28. If Play lists "set up your app" tasks that block rollout, finish only the ones it names.
29. On the Testers tab, copy the "Join on Android" link.

**E. On the phone**

30. Uninstall the old sideloaded Stockbot first: a Play-signed app can't update it. Household data on the server stays.
31. Open the join link while signed in as a tester, accept, and install Stockbot from Play.
32. Sign in, allow notifications, close the app, scan an item, and check the notification arrives and opens the pending scan.
33. Delete the decrypted `stockbot.aab` from the computer; the keys live in 1Password.

**Checked automatically afterwards:** the step-20 run fails with a named error if
any GitHub value from part B is missing or wrong. The checks cover the
`age1` recipient, the secrets, a keystore that doesn't match the fingerprint,
and the Firebase config. So a green run proves part B. An agent reads the run
and confirms it. Play Console and the phone check can't be read from CI.
Turning on automatic publishing (the service-account credential and
`ANDROID_INTERNAL_AUTO_UPLOAD`) comes after this release works, as separate steps.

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
testing-only publishing credential and set **ANDROID_INTERNAL_AUTO_UPLOAD=true**
as a **repository** variable (Settings → Secrets and variables → Actions →
Variables → Repository variables), not in the environment. The build job runs
outside **stockbot-play-internal** so it never sees that environment's values;
a flag saved there leaves every master push skipping the build.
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

Grant nothing at account level and no access to other apps. The workflow
uses the same `PLAY_INTERNAL_SERVICE_ACCOUNT_JSON` key: the helper signs a
one-hour, Play-only token request with it and sends that only to Google's token
endpoint.

Before the first production review, Play's reviewers need the D5 demo-household
sign-in. Its credentials go only into Play Console's review form, never into git.

