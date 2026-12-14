import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest
import zipfile

from play_release import (
    TOKEN_URI, firebase_config, play_api, promote_to_production, service_account_token, unsigned_gradle,
    verify_manifest, verify_zip, version_for,
)

SHA = "abcdef0" + "1" * 33


class FakePlay:
    def __init__(self, internal=("10004",), production=("10003",)):
        self.tracks = {
            "internal": {"releases": [{"status": "completed", "versionCodes": list(internal)}]},
            "production": {"releases": [{"status": "completed", "versionCodes": list(production)}]},
        }
        self.calls = []

    def __call__(self, method, path, body):
        self.calls.append((method, path, body))
        if method == "POST" and path == "":
            return {"id": "e1"}
        if method == "GET":
            return self.tracks[path.rsplit("/", 1)[1]]
        return {}

    def production_updates(self):
        return [c for c in self.calls if c[0] == "PUT" or c[1].endswith(":commit")]


def promote(play, **overrides):
    args = dict(enabled="true", event="push", ref="refs/heads/master", internal_outcome="success",
                release_conclusion="success", code="10004", name="0.1.0+abcdef0", sha=SHA)
    args.update(overrides)
    return promote_to_production(play, **args)


class PromotionTests(unittest.TestCase):
    def test_promotes_the_same_version_code_that_is_on_internal(self):
        play = FakePlay()
        self.assertIn("released to production", promote(play))
        self.assertEqual(play.production_updates(), [
            ("PUT", "/e1/tracks/production", {
                "track": "production",
                "releases": [{
                    "name": "0.1.0+abcdef0",
                    "versionCodes": ["10004"],
                    "status": "completed",
                    "releaseNotes": [{"language": "en-US", "text": "Stockbot 0.1.0+abcdef0 (commit abcdef0)."}],
                }],
            }),
            ("POST", "/e1:commit", {}),
        ])
        self.assertNotIn(("DELETE", "/e1", None), play.calls)

    def test_refusals_never_touch_production(self):
        cases = {
            "flag off": (FakePlay(), {"enabled": ""}, None),
            "flag not exactly true": (FakePlay(), {"enabled": "TRUE"}, None),
            "internal upload failed": (FakePlay(), {"internal_outcome": "failure"}, "Internal testing"),
            "internal upload skipped": (FakePlay(), {"internal_outcome": "skipped"}, "Internal testing"),
            "release run failed": (FakePlay(), {"release_conclusion": "failure"}, "Release run"),
            "manual dispatch": (FakePlay(), {"event": "workflow_dispatch"}, "master push"),
            "other branch": (FakePlay(), {"ref": "refs/heads/feature"}, "master push"),
            "older than production": (FakePlay(production=("10005",)), {}, "newer version 10005"),
            "not on internal": (FakePlay(internal=("10003",)), {}, "not on Internal testing"),
        }
        for label, (play, overrides, error) in cases.items():
            with self.subTest(label):
                if error is None:
                    self.assertIn("off", promote(play, **overrides))
                    self.assertEqual(play.calls, [])
                else:
                    with self.assertRaisesRegex(ValueError, error):
                        promote(play, **overrides)
                self.assertEqual(play.production_updates(), [])
        # The edit opened for the Play-side checks is discarded, not committed.
        play = FakePlay(production=("10005",))
        with self.assertRaises(ValueError):
            promote(play)
        self.assertEqual(play.calls[-1], ("DELETE", "/e1", None))

    def test_rerun_after_promotion_does_not_release_again(self):
        play = FakePlay(production=("10004",))
        self.assertIn("already in production", promote(play))
        self.assertEqual(play.production_updates(), [])

    def test_draft_production_releases_do_not_block_a_newer_version(self):
        play = FakePlay()
        play.tracks["production"]["releases"].append({"status": "draft", "versionCodes": ["10009"]})
        promote(play)
        self.assertEqual(len(play.production_updates()), 2)

    def test_cli_does_nothing_when_the_flag_is_off(self):
        script = Path(__file__).with_name("play_release.py").resolve()
        env = {k: v for k, v in os.environ.items() if k not in ("ANDROID_PRODUCTION_AUTO_RELEASE", "PLAY_SERVICE_ACCOUNT_JSON")}
        out = subprocess.run([sys.executable, script, "promote", "10004", "0.1.0+abcdef0"],
                             env=env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("off", out.stdout)
        env.update(ANDROID_PRODUCTION_AUTO_RELEASE="true", GITHUB_EVENT_NAME="push",
                   GITHUB_REF="refs/heads/master", INTERNAL_UPLOAD_OUTCOME="success",
                   RELEASE_CONCLUSION="success", GITHUB_SHA=SHA)
        out = subprocess.run([sys.executable, script, "promote", "10004", "0.1.0+abcdef0"],
                             env=env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 1)
        self.assertIn("Set the Play service account", out.stderr)


def _b64url_decode(part):
    return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))


class ServiceAccountTokenTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        key = Path(self.dir.name, "key.pem")
        subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048",
                        "-out", key], check=True, capture_output=True)
        self.pub = Path(self.dir.name, "pub.pem")
        subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-out", self.pub], check=True, capture_output=True)
        self.account = {"type": "service_account", "client_email": "play@stockbot.iam.gserviceaccount.com",
                        "private_key": key.read_text(), "token_uri": TOKEN_URI}
        self.posts = []

    def post(self, url, data):
        self.posts.append((url, data))
        return {"access_token": "play-token"}

    def test_signs_a_play_scoped_assertion_that_google_can_verify(self):
        token = service_account_token(json.dumps(self.account), self.post, 1_800_000_000)
        self.assertEqual(token, "play-token")
        [(url, data)] = self.posts
        self.assertEqual(url, "https://oauth2.googleapis.com/token")
        form = dict(p.split("=", 1) for p in data.decode().split("&"))
        self.assertEqual(form["grant_type"], "urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer")
        header, claims, signature = form["assertion"].split(".")
        self.assertEqual(json.loads(_b64url_decode(header)), {"alg": "RS256", "typ": "JWT"})
        self.assertEqual(json.loads(_b64url_decode(claims)), {
            "iss": "play@stockbot.iam.gserviceaccount.com",
            "scope": "https://www.googleapis.com/auth/androidpublisher",
            "aud": TOKEN_URI, "iat": 1_800_000_000, "exp": 1_800_003_600,
        })
        sig = Path(self.dir.name, "sig")
        sig.write_bytes(_b64url_decode(signature))
        check = subprocess.run(["openssl", "dgst", "-sha256", "-verify", self.pub, "-signature", sig],
                               input=f"{header}.{claims}".encode(), capture_output=True)
        self.assertEqual(check.returncode, 0, check.stderr)

    def test_never_sends_the_assertion_to_another_endpoint(self):
        self.account["token_uri"] = "https://attacker.example/token"
        with self.assertRaisesRegex(ValueError, "unexpected token endpoint"):
            service_account_token(json.dumps(self.account), self.post, 1_800_000_000)
        self.assertEqual(self.posts, [])

    def test_unusable_credentials_fail_with_a_readable_error(self):
        cases = {
            "missing": ("", "Set the Play service account"),
            "not json": ("{", "not a valid key file"),
            "no key": (json.dumps({"client_email": "x"}), "not a valid key file"),
            "bad key": (json.dumps({**self.account, "private_key": "nope"}), "could not sign"),
        }
        for label, (raw, error) in cases.items():
            with self.subTest(label), self.assertRaisesRegex(ValueError, error):
                service_account_token(raw, self.post, 1_800_000_000)
        self.assertEqual(self.posts, [])

    def test_refusals_fetch_no_token(self):
        fetched = []
        promote(play_api(lambda: fetched.append(1) or "t"), enabled="")
        self.assertEqual(fetched, [])


class PlayReleaseTests(unittest.TestCase):
    def test_keeps_debug_apk_but_removes_debug_key_from_release(self):
        gradle = """android {
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Expo's generated release template.
            signingConfig signingConfigs.debug
            minifyEnabled false
        }
    }
}
"""
        self.assertEqual(unsigned_gradle(gradle), gradle.replace(
            "            signingConfig signingConfigs.debug\n            minifyEnabled",
            "            minifyEnabled",
        ))
        with self.assertRaises(ValueError):
            unsigned_gradle(gradle.replace("            signingConfig signingConfigs.debug\n            minifyEnabled", "            minifyEnabled"))

    def test_accepts_only_the_matching_firebase_android_client(self):
        cfg = {
            "project_info": {"project_id": "stockbot-fcm", "project_number": "41"},
            "client": [{"client_info": {
                "mobilesdk_app_id": "1:41:android:test",
                "android_client_info": {"package_name": "app.stockbot"},
            }}],
        }
        encoded = lambda: base64.b64encode(json.dumps(cfg).encode()).decode()
        self.assertEqual(json.loads(firebase_config(encoded())), cfg)
        self.assertEqual(json.loads(firebase_config("\r\n".join(textwrap.wrap(encoded(), 76)))), cfg)
        cfg["client"][0]["client_info"]["android_client_info"]["package_name"] = "app.other"
        with self.assertRaises(ValueError):
            firebase_config(encoded())
        with self.assertRaises(ValueError):
            firebase_config("")

    def test_checks_a_launchable_versioned_manifest_with_push(self):
        xml = """<manifest package="app.stockbot"
 xmlns:android="http://schemas.android.com/apk/res/android"
 android:versionCode="10003" android:versionName="0.1.0+abcdef0">
 <application android:icon="@mipmap/ic_launcher">
   <activity android:name="Main"><intent-filter>
     <action android:name="android.intent.action.MAIN"/>
     <category android:name="android.intent.category.LAUNCHER"/>
   </intent-filter></activity>
   <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="scan-alerts"/>
 </application>
 </manifest>"""
        verify_manifest(xml, "10003", "0.1.0+abcdef0")
        for invalid in (
            xml.replace("app.stockbot", "app.other"),
            xml.replace("10003", "10002"),
            xml.replace("scan-alerts", "default"),
            xml.replace("application android:", 'application android:debuggable="true" android:'),
            xml.replace("intent.category.LAUNCHER", "intent.category.DEFAULT"),
        ):
            with self.subTest(manifest=invalid), self.assertRaises(ValueError):
                verify_manifest(invalid, "10003", "0.1.0+abcdef0")

    def test_refuses_debug_signatures_and_single_archives(self):
        def bundle(*, debug_signature=False, emulator=True):
            result = io.BytesIO()
            with zipfile.ZipFile(result, "w") as zip:
                zip.writestr("base/lib/arm64-v8a/libstockbot.so", "")
                if emulator:
                    zip.writestr("base/lib/x86_64/libstockbot.so", "")
                zip.writestr("base/resources.pb", b"google_app_id\0gcm_defaultSenderId")
                if debug_signature:
                    zip.writestr("META-INF/ANDROIDD.RSA", "")
            return result

        verify_zip(bundle())
        with self.assertRaisesRegex(ValueError, "unsigned"):
            verify_zip(bundle(debug_signature=True))
        with self.assertRaisesRegex(ValueError, "architecture"):
            verify_zip(bundle(emulator=False))

    def test_version_code_advances_for_new_runs_and_is_repeatable_for_retries(self):
        sha = "abcdef0" + "0" * 33
        self.assertEqual(version_for("1", sha), ("10001", "0.1.0+abcdef0"))
        self.assertEqual(version_for("2", sha), ("10002", "0.1.0+abcdef0"))
        with self.assertRaises(ValueError):
            version_for("2", "master")

    def test_current_source_is_eligible_when_builds_finish_out_of_order(self):
        script = Path(__file__).with_name("play_release.py").resolve()
        with tempfile.TemporaryDirectory() as tmp:
            cwd = Path(tmp)
            env = dict(os.environ, GIT_AUTHOR_NAME="Release Test", GIT_AUTHOR_EMAIL="test@example.invalid",
                       GIT_COMMITTER_NAME="Release Test", GIT_COMMITTER_EMAIL="test@example.invalid")
            def git(*args):
                return subprocess.check_output(("git", *args), cwd=cwd, env=env, text=True).strip()

            git("init", "-q")
            android = cwd / "android-shell"
            android.mkdir()
            revisions = []
            for source in ("released A", "slow B", "fast C"):
                android.joinpath("app.txt").write_text(source)
                git("add", ".")
                git("commit", "-qm", source)
                revisions.append(git("rev-parse", "HEAD"))
            # A web-only commit after C must not keep the current Android build out.
            cwd.joinpath("web.txt").write_text("unrelated")
            git("add", ".")
            git("commit", "-qm", "web-only change")
            tip = git("rev-parse", "HEAD")
            arrival_order = [revisions[0], revisions[2], revisions[1]]
            eligible = []
            for candidate in arrival_order:
                output = subprocess.check_output(
                    [sys.executable, script, "freshness", candidate, tip], cwd=cwd, text=True,
                ).strip()
                if output == "current=true":
                    eligible.append(candidate)
            self.assertEqual(eligible, [revisions[2]])
