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

from play_release import firebase_config, unsigned_gradle, verify_manifest, verify_zip, version_for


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
