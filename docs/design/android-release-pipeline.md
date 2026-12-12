# Android release pipeline plan

Status: plan, 2026-12-12. Decisions D1–D6 are CJ's; everything else is decided here.

## Where we are

- `.github/workflows/android-apk.yml` builds a debug-signed, arm64-only release APK on each change to `android-shell/`, `ui/` or `shared/`, and uploads it as a 30-day workflow artifact.
- Push alerts (FCM) ship in the shell when `ANDROID_GOOGLE_SERVICES_JSON_B64` is set.
- The shell loads `https://stockbot.rhionin.com` in a WebView. Web changes reach the phone without an app release; only shell, `ui/` and `shared/` changes need a new build.
- `version` is fixed at `0.1.0` and there is no `versionCode`, so a second install cannot upgrade over the first through any store.

## Target pipeline

```
push to master (android-shell/, ui/, shared/ changed)
  └─ android-release.yml
       ├─ typecheck + shell tests
       ├─ expo prebuild, gradle bundleRelease (AAB, all ABIs) + assembleRelease (APK)
       ├─ sign with the upload key (GitHub secret)
       ├─ versionCode = GitHub run number offset, versionName = release tag (vYYYYMMDD-sha)
       └─ publish to the channel chosen in D1 (internal track by default)
promotion to the wider audience: one manual workflow_dispatch (D4)
```

Fixed technical choices (not CJ's call):

| Topic | Choice | Reason in one line |
|---|---|---|
| Build host | GitHub Actions, the existing gradle path | Already green; no new account or per-build cost. |
| Store upload | `r0adkll/upload-google-play` with a service-account JSON secret | Smallest moving part; no Ruby/fastlane. |
| Version code | `10000 + github.run_number` of the release workflow | Monotonic, no commit back to master. |
| Version name | The `vYYYYMMDD-sha` tag `release.yml` already makes | Same string `GET /api/build` shows. |
| Launcher icon | Adaptive icon from the Stockbot can mark | Required by Play; shell has none today. |
| Secrets | GitHub Actions secrets only, never in git | Repo is public. |
| Tests | A behavior test that the built app's manifest has the package, version code and icon; Play upload runs only on master | No manual checks. |

## Decisions for CJ

**D1. Where installs come from**

| Option | Who can install | CJ setup | Time to first install | Cost |
|---|---|---|---|---|
| **Play internal testing** (rec.) | Up to 100 listed emails | Play account, app listing, testers list | ~1 day after account verification | $25 once |
| Play closed → production | Anyone on Play | Above + D2 gate + store review | ≥14 days (personal account) | $25 once |
| GitHub Releases APK | Anyone with the link, sideload | None | Same day | $0 |
| Firebase App Distribution | Invited emails, tester app | Invite testers (grokbot can wire it) | Same day | $0 |

**D2. Play developer account type** (only if D1 is Play)

| Option | Gate before production | Paperwork |
|---|---|---|
| **Personal** (rec. unless a company exists) | Closed test, ≥12 testers opted in for 14 straight days | Government ID |
| Organization | None | D-U-N-S number, org verification |

**D3. Signing key custody**

| Option | Lost-key recovery | Who holds what |
|---|---|---|
| **Play App Signing + upload key in GitHub secret** (rec.) | Google resets the upload key | Google: app key. GitHub + CJ's 1Password: upload key |
| Self-managed key only | None: lost key = new app id | GitHub + CJ's 1Password |

**D4. When a release goes out**

| Option | Internal/test channel | Wider audience |
|---|---|---|
| **Auto to internal on master, manual promote** (rec.) | Every qualifying master push | One-click workflow_dispatch |
| Fully automatic | Every qualifying master push | Every qualifying master push |
| Tag-driven only | Only on a manual tag | Same tag |

**D5. Play review login** (only if D1 reaches production; Play requires working credentials for any app behind a login)

| Option | Effect on CJ's data |
|---|---|
| **Dedicated demo household on stockbot.rhionin.com** (rec.) | Isolated by household; reviewer sees sample data only |
| CJ's real household | Reviewer sees real pantry |

**D6. Who does the console work**

| Step | Default owner |
|---|---|
| Create Play developer account, pay, verify identity | CJ (needs CJ's ID and card) |
| Create the app `app.stockbot`, store listing, data-safety form | Claude drafts the text in-repo, CJ pastes |
| Service account for Play API in GCP project `stockbot-fcm`, invite it in Play Console | grokbot (GCP side), CJ (Play invite) |
| Generate the upload key, store it in GitHub secrets + 1Password | CJ (one `keytool` command; Claude writes the exact steps) |

## Order of work

1. Done in this change: rounded can logo, adaptive launcher icon from it.
2. After D1–D4: `android-release.yml` (signing, versioning, AAB, upload) with its manifest test.
3. After D2/D5: store listing text, data-safety answers, reviewer account.
4. First internal release once FCM is confirmed working on a phone by the automated push path.
