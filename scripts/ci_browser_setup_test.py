#!/usr/bin/env python3
"""Exercise the real setup wrapper without installing packages or browsers."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import unittest

from check_workflow_path_filters import load_workflow


ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts/ci-browser-setup.sh"
# One realistic output line per alternative in the script's permanent-error guard.
PERMANENT_ERRORS = {
    "Unable to locate package": "E: Unable to locate package poppler-utils",
    "Hash Sum mismatch": "E: Failed to fetch http://archive.ubuntu.com/pool/x.deb  Hash Sum mismatch",
    "not signed": "E: The repository 'https://example.com jammy InRelease' is not signed.",
    "NO_PUBKEY": "W: GPG error: https://example.com InRelease: NO_PUBKEY 0123456789ABCDEF",
    "does not have a Release file": "E: The repository 'https://example.com jammy' does not have a Release file.",
    "403 Forbidden": "E: Failed to fetch https://example.com/x.deb 403 Forbidden [IP: 1.2.3.4 443]",
    "404 Not Found": "E: Failed to fetch http://archive.ubuntu.com/pool/x.deb 404 Not Found [IP: 1.2.3.4 80]",
    "EACCES": "npm error code EACCES",
    "ENOSPC": "npm error code ENOSPC",
    "Permission denied": "bash: /usr/local/bin/x: Permission denied",
    "No space left on device": "dpkg: error: cannot write: No space left on device",
}
DRIVER = """#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys

name = Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as stream:
    stream.write(json.dumps([name, *args]) + "\\n")
if name == "timeout":
    assert args[:2] == ["--kill-after=5s", "180s"], args
    if os.environ.get("REAL_TIMEOUT"):
        os.execv(os.environ["REAL_TIMEOUT"], [
            os.environ["REAL_TIMEOUT"], "--kill-after=0.1s", "0.1s", *args[2:],
        ])
    if os.environ.get("TIMEOUT_RESULT"):
        print(os.environ.get("FAILURE_TEXT", ""), flush=True)
        sys.exit(int(os.environ["TIMEOUT_RESULT"]))
    os.execvp(args[2], args[2:])
if name == "sleep":
    sys.exit(0)
if os.environ.get("BLOCK_SETUP"):
    __import__("time").sleep(60)
state = Path(os.environ["STATE"])
count = int(state.read_text()) + 1 if state.exists() else 1
state.write_text(str(count))
results = json.loads(os.environ.get("RESULTS", "[0]"))
result = results[min(count - 1, len(results) - 1)]
if result:
    print(os.environ.get("FAILURE_TEXT", ""), flush=True)
sys.exit(result)
"""


class BrowserSetupTests(unittest.TestCase):
    def setUp(self):
        self.real_timeout = shutil.which("timeout")
        self.assertIsNotNone(self.real_timeout)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        binaries = self.directory / "bin"
        binaries.mkdir()
        for name in ("sudo", "npx", "sleep", "timeout"):
            path = binaries / name
            path.write_text(DRIVER)
            path.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{binaries}:{os.environ['PATH']}",
            "CALLS": str(self.directory / "calls"),
            "STATE": str(self.directory / "state"),
        }

    def run_setup(self, *args, results=(0,), text="", **env):
        return subprocess.run(
            ["bash", str(SCRIPT), *args],
            env={**self.env, "RESULTS": json.dumps(results), "FAILURE_TEXT": text, **env},
            capture_output=True,
            text=True,
            timeout=10,
        )

    def calls(self, name=None):
        path = self.directory / "calls"
        calls = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
        return [call for call in calls if name is None or call[0] == name]

    def test_healthy_modes_keep_exact_install_commands(self):
        for mode, expected in (
            ("poppler", [
                ["sudo", "apt-get", "-o", "APT::Update::Error-Mode=any", "update"],
                ["sudo", "apt-get", "install", "-y", "poppler-utils"],
            ]),
            ("chromium", [["npx", "playwright", "install", "--with-deps", "chromium"]]),
            ("chromium-deps", [["npx", "playwright", "install-deps", "chromium"]]),
        ):
            with self.subTest(mode=mode):
                before = len(self.calls())
                result = self.run_setup(mode)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                commands = [call for call in self.calls()[before:] if call[0] in {"sudo", "npx"}]
                self.assertEqual(commands, expected)
                self.assertIn("attempt=1 status=0", result.stdout)
        self.assertEqual(self.calls("sleep"), [])

    def test_control_fails_but_candidate_recovers_transient_dns(self):
        control = self.run_setup("--once", "chromium-deps", results=(100, 0),
                                 text="Temporary failure resolving 'archive.ubuntu.com'")
        self.assertEqual(control.returncode, 100)
        (self.directory / "state").unlink()
        candidate = self.run_setup("chromium-deps", results=(100, 0),
                                   text="Temporary failure resolving 'archive.ubuntu.com'")
        self.assertEqual(candidate.returncode, 0, candidate.stdout)
        self.assertIn("attempt=1 status=100", candidate.stdout)
        self.assertIn("attempt=2 status=0", candidate.stdout)
        self.assertEqual(self.calls("sleep"), [["sleep", "15"]])
        self.assertEqual(len(self.calls("npx")), 3)

    def test_persistent_dns_fails_after_two_attempts(self):
        result = self.run_setup("chromium", results=(100,), text="Temporary failure resolving 'archive.ubuntu.com'")
        self.assertEqual(result.returncode, 100)
        self.assertEqual(len(self.calls("npx")), 2)
        self.assertEqual(len(self.calls("timeout")), 2)
        self.assertEqual(self.calls("sleep"), [["sleep", "15"]])

    def test_poppler_update_failure_does_not_install(self):
        result = self.run_setup("poppler", results=(100,), text="E: The repository is not signed.")
        self.assertEqual(result.returncode, 100)
        self.assertEqual(len(self.calls("sudo")), 1)
        self.assertEqual(self.calls("sudo")[0][-1], "update")
        self.assertEqual(self.calls("sleep"), [])

    def test_poppler_recovers_transient_dns_during_install(self):
        result = self.run_setup("poppler", results=(0, 100, 0, 0),
                                text="Temporary failure resolving 'security.ubuntu.com'")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(len(self.calls("sudo")), 4)
        self.assertEqual(len(self.calls("timeout")), 2)

    def test_each_permanent_pattern_blocks_dns_retry(self):
        # Every alternative needs its own lock: each fixture would recover on a
        # second attempt (results 100 then 0), so deleting one alternative from
        # the script turns a 100 exit into a retried success.
        for pattern, line in PERMANENT_ERRORS.items():
            with self.subTest(pattern=pattern):
                before = len(self.calls("timeout"))
                (self.directory / "state").unlink(missing_ok=True)
                result = self.run_setup("chromium-deps", results=(100, 0),
                                        text=f"Temporary failure resolving 'archive.ubuntu.com'\n{line}")
                self.assertEqual(result.returncode, 100, result.stdout)
                self.assertEqual(len(self.calls("timeout")) - before, 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_permanent_error_list_matches_the_script(self):
        script = SCRIPT.read_text()
        match = re.search(r"grep -Eqi '([^']*Unable to locate package[^']*)'", script)
        self.assertIsNotNone(match, "permanent error guard not found in the script")
        self.assertEqual(set(match.group(1).split("|")), set(PERMANENT_ERRORS))
        # A fixture that matches a second alternative would mask deleting its own.
        for pattern, line in PERMANENT_ERRORS.items():
            matching = [p for p in PERMANENT_ERRORS if re.search(p, line, re.I)]
            self.assertEqual(matching, [pattern], line)

    def test_non_dns_failures_are_not_retried(self):
        # Without DNS output these are never retried, so this does not lock the
        # permanent-error list; test_each_permanent_pattern_blocks_dns_retry does.
        for text in ("E: Unable to locate package poppler-utils", "Hash Sum mismatch", "403 Forbidden",
                     "AssertionError: expected true", "Process timed out"):
            with self.subTest(text=text):
                before = len(self.calls("timeout"))
                result = self.run_setup("chromium-deps", results=(42,), text=text)
                self.assertEqual(result.returncode, 42)
                self.assertEqual(len(self.calls("timeout")) - before, 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_retry_preserves_final_permanent_error(self):
        # The first attempt has a DNS error; the second fails with its own status.
        result = self.run_setup("chromium-deps", results=(100, 43), text="Temporary failure resolving")
        self.assertEqual(result.returncode, 43)
        self.assertEqual(len(self.calls("npx")), 2)

    def test_permanent_error_wins_over_dns_output(self):
        result = self.run_setup("chromium-deps", results=(100, 0),
                                text="Temporary failure resolving\nE: Unable to locate package missing")
        self.assertEqual(result.returncode, 100)
        self.assertEqual(len(self.calls("npx")), 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_real_timeout_terminates_blocked_setup(self):
        started = time.monotonic()
        result = self.run_setup("chromium", REAL_TIMEOUT=self.real_timeout, BLOCK_SETUP="1")
        self.assertEqual(result.returncode, 124)
        self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(len(self.calls("timeout")), 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_timeout_without_dns_is_not_retried(self):
        result = self.run_setup("chromium", TIMEOUT_RESULT="124")
        self.assertEqual(result.returncode, 124)
        self.assertEqual(len(self.calls("timeout")), 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_dns_timeout_is_bounded_to_two_attempts(self):
        result = self.run_setup("chromium", TIMEOUT_RESULT="124", text="Temporary failure resolving")
        self.assertEqual(result.returncode, 124)
        self.assertEqual(len(self.calls("timeout")), 2)
        self.assertEqual(self.calls("sleep"), [["sleep", "15"]])

    def test_cancellation_is_not_retried_even_after_dns_output(self):
        for status in (130, 137, 143):
            with self.subTest(status=status):
                before = len(self.calls("timeout"))
                result = self.run_setup("chromium", TIMEOUT_RESULT=str(status),
                                        text="Temporary failure resolving")
                self.assertEqual(result.returncode, status)
                self.assertEqual(len(self.calls("timeout")) - before, 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_only_closed_setup_modes_are_accepted(self):
        for args in ((), ("npm test",), ("poppler", "unexpected"), ("--once", "npm test")):
            with self.subTest(args=args):
                result = self.run_setup(*args)
                self.assertEqual(result.returncode, 2)
        self.assertEqual(self.calls(), [])


class WorkflowContractTests(unittest.TestCase):
    def test_retry_is_limited_to_browser_setup_steps(self):
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        wrapped = {}
        for job_id, job in jobs.items():
            for step in job.get("steps", []):
                if "ci-browser-setup.sh" in step.get("run", ""):
                    wrapped[(job_id, step["name"])] = step
        expected = {
            ("e2e-shard", "Install Poppler (pdftoppm for print ruler e2e)"): "poppler",
            ("e2e-shard", "Install Playwright browsers"): "chromium",
            ("e2e-shard", "Install Playwright browser system dependencies"): "chromium-deps",
            ("denver", "Install Playwright browsers"): "chromium",
            ("denver", "Install Playwright browser system dependencies"): "chromium-deps",
        }
        contract = next(s for s in jobs["shell"]["steps"] if s.get("name") == "Browser setup recovery contract")
        self.assertIn("python3 scripts/ci_browser_setup_test.py", contract["run"])
        self.assertEqual(set(wrapped), set(expected))
        for key, mode in expected.items():
            step = wrapped[key]
            self.assertEqual(step["run"], f"bash ../scripts/ci-browser-setup.sh {mode}")
            if key[0] == "denver":
                self.assertEqual(step["working-directory"], "frontend")
            # Denver runs each step only when its area changed.
            gate = "env.E2E_AREA == 'true' && " if key[0] == "denver" else ""
            if mode == "chromium":
                self.assertEqual(step["if"], gate + "steps.playwright-cache.outputs.cache-hit != 'true'")
            if mode == "chromium-deps":
                self.assertEqual(step["if"], gate + "steps.playwright-cache.outputs.cache-hit == 'true'")
        self.assertEqual(jobs["e2e-shard"]["defaults"]["run"]["working-directory"], "frontend")

    def test_test_commands_remain_direct_and_unchanged(self):
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        expected = {
            ("denver-go", "Run Go tests"): "go test ./...",
            ("denver", "Run Vitest"): "npx vitest --run --reporter=dot",
            ("denver", "Run shopping-list e2e"): "npx playwright test e2e/shopping-list.spec.ts",
            ("e2e-shard", "Run contrast-a11y then shopping-list in order"):
                "npx playwright test e2e/contrast-a11y.spec.ts e2e/shopping-list.spec.ts --workers=1",
            ("e2e-shard", "Run Playwright e2e shard ${{ matrix.shard }}"):
                r"npx playwright test $(ls e2e/*.spec.ts | grep -Ev 'e2e/(contrast-a11y|shopping-list)\.spec\.ts')"
                ' --shard="$SHARD"',
        }
        for (job_id, name), command in expected.items():
            step = next(step for step in jobs[job_id]["steps"] if step["name"] == name)
            self.assertEqual(step["run"], command)


if __name__ == "__main__":
    unittest.main()
