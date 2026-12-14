"""Build-input and bundle validation for Stockbot Play releases."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

PACKAGE = "app.stockbot"
# Fixed so no operator input can choose where a build lands.
INTERNAL_TRACK = "internal"
PRODUCTION_TRACK = "production"
PROJECT = "stockbot-fcm"
ANDROID = "{http://schemas.android.com/apk/res/android}"
SIGNATURE = re.compile(r"^META-INF/(?:[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)$", re.I)


def firebase_config(encoded):
    try:
        data = base64.b64decode(encoded.replace("\r", "").replace("\n", ""), validate=True)
        cfg = json.loads(data)
        project = cfg["project_info"]
        clients = [
            client["client_info"]
            for client in cfg["client"]
            if client["client_info"]["android_client_info"]["package_name"] == PACKAGE
        ]
        valid = (
            project["project_id"] == PROJECT
            and project["project_number"].isdigit()
            and len(clients) == 1
            and clients[0]["mobilesdk_app_id"].startswith(
                f"1:{project['project_number']}:android:"
            )
        )
    except (ValueError, TypeError, KeyError, AttributeError):
        raise ValueError("A valid Firebase configuration for Stockbot is required.") from None
    if not valid:
        raise ValueError("Firebase must match the Stockbot Android app and project.")
    return data


def unsigned_gradle(source):
    # Fail closed if Expo changes its generated release-signing template.
    release_debug = re.compile(
        r"(?m)^([ \t]+)release[ \t]*\{[ \t]*\n"
        r"(?:(?!\1\})[^\n]*\n)*?"
        r"^[ \t]+signingConfig[ \t]+signingConfigs\.debug[ \t]*\n"
    )
    match = list(release_debug.finditer(source))
    if len(match) != 1:
        raise ValueError("The generated release signing block no longer matches Expo's template.")
    start, end = match[0].span()
    return source[:start] + source[start:end].rsplit("\n", 2)[0] + "\n" + source[end:]


def version_for(run_number, sha):
    if not re.fullmatch(r"[1-9][0-9]*", run_number) or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Release version requires a GitHub run number and full commit SHA.")
    code = 10000 + int(run_number)
    if code > 2100000000:
        raise ValueError("Release version code exceeds Google Play's limit.")
    return str(code), f"0.1.0+{sha[:7]}"


def verify_manifest(xml, code, version):
    root = ET.fromstring(xml)
    app = root.find("application")
    if (
        root.tag != "manifest"
        or root.get("package") != PACKAGE
        or root.get(ANDROID + "versionCode") != code
        or root.get(ANDROID + "versionName") != version
        or app is None
        or app.get(ANDROID + "debuggable", "false") != "false"
        or not app.get(ANDROID + "icon")
    ):
        raise ValueError("Bundle identity, version, or release launcher configuration is wrong.")
    launcher = any(
        {n.get(ANDROID + "name") for n in intent.findall("action")}
        >= {"android.intent.action.MAIN"}
        and {n.get(ANDROID + "name") for n in intent.findall("category")}
        >= {"android.intent.category.LAUNCHER"}
        for activity in list(app.findall("activity")) + list(app.findall("activity-alias"))
        for intent in activity.findall("intent-filter")
    )
    channel = any(
        n.get(ANDROID + "name") == "com.google.firebase.messaging.default_notification_channel_id"
        and n.get(ANDROID + "value", "") == "scan-alerts"
        for n in app.findall("meta-data")
    )
    if not launcher or not channel:
        raise ValueError("Bundle must have a launchable activity and the scan-alerts channel.")


def verify_zip(bundle, signed=False):
    with zipfile.ZipFile(bundle) as archive:
        entries = archive.namelist()
        if len(entries) != len(set(entries)):
            raise ValueError("Bundle contains duplicate entries.")
        signatures = any(SIGNATURE.match(name) for name in entries)
        if signatures != signed:
            raise ValueError("Expected a signed bundle." if signed else "Expected an unsigned bundle.")
        abis = {
            name.split("/")[2]
            for name in entries
            if re.fullmatch(r"base/lib/[^/]+/[^/]+\.so", name)
        }
        if not {"arm64-v8a", "x86_64"}.issubset(abis):
            raise ValueError("Bundle is missing a supported 64-bit Android architecture.")
        resources = archive.read("base/resources.pb")
        if b"google_app_id" not in resources or b"gcm_defaultSenderId" not in resources:
            raise ValueError("Bundle is missing Firebase app resources.")


def current_android_snapshot(candidate, tip):
    result = subprocess.run([
        "git", "diff", "--quiet", "--no-ext-diff", candidate, tip, "--",
        "android-shell", "ui", "shared", "frontend/.nvmrc", ".github/workflows/android-release.yml",
    ], check=False)
    if result.returncode not in (0, 1):
        raise ValueError("Could not compare the candidate with current master.")
    return result.returncode == 0


def _version_codes(track):
    codes = set()
    for release in track.get("releases", []):
        if release.get("status") in ("completed", "inProgress", "halted"):
            codes.update(int(code) for code in release.get("versionCodes", []))
    return codes


def promote_to_production(request, *, enabled, event, ref, internal_outcome,
                          release_conclusion, code, name, sha):
    """Promote the version code already on internal to production.

    `request(method, path, body)` calls the Play Developer API relative to the
    app's edits collection. Every refusal happens before a production update.
    Returns a short user-facing summary.
    """
    if enabled != "true":
        return "Production auto-release is off; nothing was promoted."
    if event != "push" or ref != "refs/heads/master":
        raise ValueError("Only a master push can release to production.")
    if internal_outcome != "success":
        raise ValueError("This version did not reach Internal testing, so it was not promoted.")
    if release_conclusion != "success":
        raise ValueError("The Release run for this commit did not pass, so it was not promoted.")
    if not re.fullmatch(r"[1-9][0-9]*", code) or not re.fullmatch(r"[0-9a-f]{40}", sha) or not name:
        raise ValueError("Promotion requires a version code, version name and full commit SHA.")
    code = int(code)

    edit = request("POST", "", {})["id"]
    try:
        if code not in _version_codes(request("GET", f"/{edit}/tracks/{INTERNAL_TRACK}", None)):
            raise ValueError(f"Version {code} is not on Internal testing, so it was not promoted.")
        live = _version_codes(request("GET", f"/{edit}/tracks/{PRODUCTION_TRACK}", None))
        newest = max(live, default=0)
        if newest > code:
            raise ValueError(f"Production already has newer version {newest}; {code} was not promoted.")
        if newest == code:
            return f"Version {code} is already in production."
        request("PUT", f"/{edit}/tracks/{PRODUCTION_TRACK}", {
            "track": PRODUCTION_TRACK,
            "releases": [{
                "name": name,
                "versionCodes": [str(code)],
                "status": "completed",
                "releaseNotes": [{
                    "language": "en-US",
                    "text": f"Stockbot {name} (commit {sha[:7]}).",
                }],
            }],
        })
        request("POST", f"/{edit}:commit", {})
        edit = None
        return f"Version {code} ({name}) released to production."
    finally:
        if edit is not None:
            try:
                request("DELETE", f"/{edit}", None)
            except (OSError, ValueError):
                pass


TOKEN_URI = "https://oauth2.googleapis.com/token"
PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher"


def _b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def service_account_token(raw, post, now):
    """Exchange a Play service-account key for a one-hour access token."""
    if not raw:
        raise ValueError("Set the Play service account for production release.")
    try:
        account = json.loads(raw)
        email, key = account["client_email"], account["private_key"]
    except (ValueError, KeyError, TypeError):
        raise ValueError("The Play service account is not a valid key file.") from None
    # The signed assertion is a bearer credential: only Google's endpoint gets it.
    if account.get("token_uri", TOKEN_URI) != TOKEN_URI:
        raise ValueError("The Play service account names an unexpected token endpoint.")
    header = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64url(json.dumps({
        "iss": email, "scope": PLAY_SCOPE, "aud": TOKEN_URI, "iat": now, "exp": now + 3600,
    }).encode())
    unsigned = f"{header}.{claims}"
    fd, key_path = tempfile.mkstemp()
    try:
        with os.fdopen(fd, "w") as f:
            f.write(key)
        signature = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", key_path],
            input=unsigned.encode(), capture_output=True, check=True,
        ).stdout
    except subprocess.CalledProcessError:
        raise ValueError("The Play service account key could not sign a request.") from None
    finally:
        os.unlink(key_path)
    reply = post(TOKEN_URI, urllib.parse.urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
        "assertion": f"{unsigned}.{_b64url(signature)}",
    }).encode())
    token = reply.get("access_token")
    if not token:
        raise ValueError("Google did not issue a Play access token.")
    return token


def _post_form(url, data):
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "Content-Type": "application/x-www-form-urlencoded",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        raise ValueError(f"Google refused the Play service account ({e.code}).") from None


def play_api(get_token):
    """Play edits client; get_token runs on the first call, so a refusal needs no credential."""
    base = f"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{PACKAGE}/edits"
    token = []

    def request(method, path, body):
        if not token:
            token.append(get_token())
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(base + path, data=data, method=method, headers={
            "Authorization": f"Bearer {token[0]}",
            "Content-Type": "application/json",
        })
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as e:
            raise ValueError(f"Google Play refused the request ({e.code}).") from None
        return json.loads(raw) if raw else {}

    return request


def verify_bundle(bundle, bundletool, code, version):
    verify_zip(bundle)
    args = ["java", "-jar", bundletool]
    subprocess.run(args + ["validate", f"--bundle={bundle}"], check=True)
    xml = subprocess.check_output(args + ["dump", "manifest", f"--bundle={bundle}"])
    verify_manifest(xml, code, version)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    firebase = sub.add_parser("firebase")
    firebase.add_argument("path", type=Path)
    gradle = sub.add_parser("unsigned-gradle")
    gradle.add_argument("path", type=Path)
    verify = sub.add_parser("verify")
    verify.add_argument("bundle")
    verify.add_argument("bundletool")
    verify.add_argument("code")
    verify.add_argument("version")
    sub.add_parser("version")
    freshness = sub.add_parser("freshness")
    freshness.add_argument("candidate")
    freshness.add_argument("tip")
    promote = sub.add_parser("promote")
    promote.add_argument("code")
    promote.add_argument("name")
    opts = parser.parse_args()
    try:
        if opts.command == "firebase":
            opts.path.write_bytes(firebase_config(os.getenv("ANDROID_FIREBASE_CONFIG", "")))
        elif opts.command == "unsigned-gradle":
            opts.path.write_text(unsigned_gradle(opts.path.read_text()))
        elif opts.command == "version":
            code, name = version_for(os.getenv("GITHUB_RUN_NUMBER", ""), os.getenv("GITHUB_SHA", ""))
            print(f"code={code}\nname={name}")
        elif opts.command == "freshness":
            print(f"current={str(current_android_snapshot(opts.candidate, opts.tip)).lower()}")
        elif opts.command == "promote":
            print(promote_to_production(
                play_api(lambda: service_account_token(
                    os.getenv("PLAY_SERVICE_ACCOUNT_JSON", ""), _post_form, int(time.time()))),
                enabled=os.getenv("ANDROID_PRODUCTION_AUTO_RELEASE", ""),
                event=os.getenv("GITHUB_EVENT_NAME", ""),
                ref=os.getenv("GITHUB_REF", ""),
                internal_outcome=os.getenv("INTERNAL_UPLOAD_OUTCOME", ""),
                release_conclusion=os.getenv("RELEASE_CONCLUSION", ""),
                code=opts.code,
                name=opts.name,
                sha=os.getenv("GITHUB_SHA", ""),
            ))
        else:
            verify_bundle(opts.bundle, opts.bundletool, opts.code, opts.version)
    except (ValueError, OSError, KeyError, ET.ParseError, zipfile.BadZipFile, subprocess.CalledProcessError) as e:
        parser.exit(1, f"{e}\n")


if __name__ == "__main__":
    main()
