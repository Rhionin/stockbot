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
PLAYWRIGHT = "node_modules/.bin/playwright"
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
# One realistic output line per alternative in the script's transient-failure guard.
TRANSIENT_ERRORS = {
    "Connection timed out": "E: Failed to fetch http://azure.archive.ubuntu.com/x.deb  Connection timed out [IP: 1.2.3.4 80]",
    "Connection failed": "E: Failed to fetch http://azure.archive.ubuntu.com/x.deb  Connection failed [IP: 1.2.3.4 80]",
    "Could not connect": "E: Could not connect to azure.archive.ubuntu.com:80 (1.2.3.4).",
    "Connection reset": "E: Failed to fetch http://azure.archive.ubuntu.com/x.deb  Connection reset by peer",
    "Unable to fetch some archives": "E: Unable to fetch some archives, maybe run apt-get update?",
}
DNS = "Temporary failure resolving 'archive.ubuntu.com'"
RECORD = re.compile(
    r"^ci_browser_setup mode=(\S+) attempt=(\d+) status=(\d+) duration_seconds=(\d+) "
    r"dns_failure=(true|false) timed_out=(true|false) transient_failure=(true|false)$",
    re.M,
)
# Stands in for sudo, timeout, sleep, dpkg, apt-get and playwright. sudo and
# timeout pass through to the command they wrap; apt-get and playwright do the
# "work" and return the next status from RESULTS.
DRIVER = """#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys
import time

name = Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as stream:
    stream.write(json.dumps([name, *args]) + "\\n")
if name == "sudo":
    env = dict(os.environ)
    if args[0] == "env":
        args = args[1:]
        while "=" in args[0]:
            key, value = args.pop(0).split("=", 1)
            env[key] = value
    os.execvpe(args[0], args, env)
if name == "timeout":
    assert args[0].startswith("--kill-after=") and args[1].endswith("s"), args
    if os.environ.get("REAL_TIMEOUT"):
        os.execv(os.environ["REAL_TIMEOUT"], [os.environ["REAL_TIMEOUT"], *args])
    os.execvp(args[2], args[2:])
if name in ("sleep", "dpkg"):
    sys.exit(0)
if os.environ.get("APT_CONFIG"):
    with open(os.environ["APT_SEEN"], "a") as stream:
        stream.write(Path(os.environ["APT_CONFIG"]).read_text())
if os.environ.get("BLOCK_SETUP"):
    # sleep-ok: simulates a setup that hangs until the wrapper's timeout kills it
    time.sleep(60)
# sleep-ok: simulates a setup that takes SETUP_SECONDS
time.sleep(float(os.environ.get("SETUP_SECONDS", "0")))
state = Path(os.environ["STATE"])
count = int(state.read_text()) + 1 if state.exists() else 1
state.write_text(str(count))
results = json.loads(os.environ.get("RESULTS", "[0]"))
result = results[min(count - 1, len(results) - 1)]
if result:
    print(os.environ.get("FAILURE_TEXT", ""), flush=True)
sys.exit(result)
"""
WORK = {"apt-get", "playwright"}


def records(output):
    return [
        {"attempt": int(m[2]), "status": int(m[3]), "dns": m[5] == "true",
         "timed_out": m[6] == "true", "transient": m[7] == "true"}
        for m in RECORD.finditer(output)
    ]


class BrowserSetupTests(unittest.TestCase):
    def setUp(self):
        self.real_timeout = shutil.which("timeout")
        self.assertIsNotNone(self.real_timeout)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        binaries = self.directory / "bin"
        binaries.mkdir()
        local = self.directory / "node_modules/.bin"
        local.mkdir(parents=True)
        for path in [binaries / name for name in ("sudo", "timeout", "sleep", "dpkg", "apt-get")] + [
            local / "playwright"
        ]:
            path.write_text(DRIVER)
            path.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{binaries}:{os.environ['PATH']}",
            "CALLS": str(self.directory / "calls"),
            "STATE": str(self.directory / "state"),
            "APT_SEEN": str(self.directory / "apt-seen"),
        }

    def run_setup(self, *args, results=(0,), text="", **env):
        (self.directory / "state").unlink(missing_ok=True)
        return subprocess.run(
            ["bash", str(SCRIPT), *args],
            cwd=self.directory,
            env={**self.env, "RESULTS": json.dumps(results), "FAILURE_TEXT": text, **env},
            capture_output=True,
            text=True,
            timeout=15,
        )

    def calls(self, name=None):
        path = self.directory / "calls"
        calls = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
        return [call for call in calls if name is None or call[0] == name]

    def mark(self):
        return len(self.calls())

    def since(self, mark, names):
        return [call for call in self.calls()[mark:] if call[0] in names]

    def assert_root_bounded(self, call, command, limit=180, kill_after=10):
        self.assertEqual(call[0], "sudo")
        self.assertEqual(call[1], "env")
        self.assertTrue(call[2].startswith("PATH="), call)
        self.assertTrue(call[3].startswith("APT_CONFIG="), call)
        # The deadline belongs to root: a runner-owned timeout cannot kill root apt.
        self.assertEqual(call[4:6], ["timeout", f"--kill-after={kill_after}s"])
        self.assertLessEqual(int(call[6].rstrip("s")), limit)
        self.assertEqual(call[7:], command)

    def test_healthy_modes_run_root_work_under_a_root_deadline(self):
        for mode, root, user in (
            ("poppler", [
                ["apt-get", "-o", "APT::Update::Error-Mode=any", "update"],
                ["apt-get", "install", "-y", "poppler-utils"],
            ], []),
            ("chromium", [[PLAYWRIGHT, "install-deps", "chromium"]], [[PLAYWRIGHT, "install", "chromium"]]),
            ("chromium-deps", [[PLAYWRIGHT, "install-deps", "chromium"]], []),
        ):
            with self.subTest(mode=mode):
                mark = self.mark()
                result = self.run_setup(mode)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                sudo = self.since(mark, {"sudo"})
                self.assertEqual(len(sudo), len(root))
                for call, command in zip(sudo, root):
                    self.assert_root_bounded(call, command)
                # Browser downloads stay with the runner user, still under a deadline.
                user_timeouts = [c for c in self.since(mark, {"timeout"}) if c[3:] in user]
                self.assertEqual([c[3:] for c in user_timeouts], user)
                self.assertEqual(len(self.since(mark, WORK)), len(root) + len(user))
                self.assertEqual(records(result.stdout), [
                    {"attempt": 1, "status": 0, "dns": False, "timed_out": False, "transient": False}])
        self.assertEqual(self.calls("sleep"), [])
        self.assertEqual(self.calls("dpkg"), [])

    def test_apt_sees_connection_retries_and_timeouts(self):
        result = self.run_setup("chromium-deps")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        seen = (self.directory / "apt-seen").read_text()
        self.assertIn('Acquire::Retries "3";', seen)
        self.assertIn('Acquire::http::Timeout "30";', seen)
        self.assertIn('Acquire::https::Timeout "30";', seen)

    def test_control_fails_but_candidate_recovers_transient_dns(self):
        control = self.run_setup("--once", "chromium-deps", results=(100, 0), text=DNS)
        self.assertEqual(control.returncode, 100)
        candidate = self.run_setup("chromium-deps", results=(100, 0), text=DNS)
        self.assertEqual(candidate.returncode, 0, candidate.stdout)
        self.assertEqual([(r["status"], r["dns"]) for r in records(candidate.stdout)], [(100, True), (0, False)])
        self.assertEqual(self.calls("sleep"), [["sleep", "15"]])

    def test_timed_out_attempt_is_retried_after_dpkg_recovery(self):
        mark = self.mark()
        result = self.run_setup("chromium-deps", results=(124, 0))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual([(r["status"], r["timed_out"]) for r in records(result.stdout)],
                         [(124, True), (0, False)])
        order = [c[0] for c in self.since(mark, {"playwright", "sleep", "dpkg"})]
        self.assertEqual(order, ["playwright", "sleep", "dpkg", "playwright"])
        self.assertEqual(self.calls("dpkg"), [["dpkg", "--configure", "-a"]])
        dpkg_sudo = [c for c in self.calls("sudo") if "dpkg" in c]
        self.assertEqual(dpkg_sudo, [["sudo", "timeout", "--kill-after=10s", "60s", "dpkg", "--configure", "-a"]])

    def test_each_transient_failure_is_retried(self):
        for pattern, line in TRANSIENT_ERRORS.items():
            with self.subTest(pattern=pattern):
                result = self.run_setup("chromium-deps", results=(100, 0), text=line)
                self.assertEqual(result.returncode, 0, result.stdout)
                self.assertEqual([(r["status"], r["transient"]) for r in records(result.stdout)],
                                 [(100, True), (0, False)])

    def test_transient_error_list_matches_the_script(self):
        script = SCRIPT.read_text()
        match = re.search(r"grep -Eqi '([^']*Connection timed out[^']*)'", script)
        self.assertIsNotNone(match, "transient failure guard not found in the script")
        self.assertEqual(set(match.group(1).split("|")), set(TRANSIENT_ERRORS))
        for pattern, line in TRANSIENT_ERRORS.items():
            matching = [p for p in TRANSIENT_ERRORS if re.search(p, line, re.I)]
            self.assertEqual(matching, [pattern], line)
            self.assertFalse(any(re.search(p, line, re.I) for p in PERMANENT_ERRORS), line)

    def test_persistent_failure_stops_after_three_attempts(self):
        result = self.run_setup("chromium-deps", results=(124,))
        self.assertEqual(result.returncode, 124)
        self.assertEqual([r["attempt"] for r in records(result.stdout)], [1, 2, 3])
        self.assertEqual(len(self.calls("playwright")), 3)
        self.assertEqual(self.calls("sleep"), [["sleep", "15"], ["sleep", "30"]])
        self.assertIn("::error title=CI setup failure (network, safe to re-run)::mode=chromium-deps attempts=3 "
                      "last_status=124", result.stdout)

    def test_poppler_update_failure_does_not_install(self):
        result = self.run_setup("poppler", results=(100,), text="E: The repository is not signed.")
        self.assertEqual(result.returncode, 100)
        self.assertEqual([c[-1] for c in self.calls("apt-get")], ["update"])
        self.assertEqual(self.calls("sleep"), [])
        self.assertIn("CI setup failure (permanent, a re-run will not help)", result.stdout)

    def test_poppler_recovers_transient_dns_during_install(self):
        result = self.run_setup("poppler", results=(0, 100, 0, 0), text=DNS)
        self.assertEqual(result.returncode, 0)
        self.assertEqual([c[-1] for c in self.calls("apt-get")],
                         ["update", "poppler-utils", "update", "poppler-utils"])
        self.assertEqual(len(records(result.stdout)), 2)

    def test_each_permanent_pattern_blocks_retry(self):
        # Every alternative needs its own lock: each fixture would recover on a
        # second attempt (results 100 then 0), so deleting one alternative from
        # the script turns a 100 exit into a retried success.
        for pattern, line in PERMANENT_ERRORS.items():
            with self.subTest(pattern=pattern):
                result = self.run_setup("chromium-deps", results=(100, 0), text=f"{DNS}\n{line}")
                self.assertEqual(result.returncode, 100, result.stdout)
                self.assertEqual(len(records(result.stdout)), 1)
        self.assertEqual(self.calls("sleep"), [])

    def test_permanent_error_wins_over_a_timeout(self):
        result = self.run_setup("chromium-deps", results=(124, 0), text=PERMANENT_ERRORS["404 Not Found"])
        self.assertEqual(result.returncode, 124)
        self.assertEqual(len(records(result.stdout)), 1)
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

    def test_unknown_failures_are_not_retried(self):
        for text in ("AssertionError: expected true", "Process timed out", ""):
            with self.subTest(text=text):
                result = self.run_setup("chromium-deps", results=(42, 0), text=text)
                self.assertEqual(result.returncode, 42)
                self.assertEqual(len(records(result.stdout)), 1)
                self.assertIn("CI setup failure (not a known network failure)", result.stdout)
        self.assertEqual(self.calls("sleep"), [])

    def test_cancellation_is_not_retried_even_after_network_output(self):
        # A fast 137 is the runner killing the step, not the attempt deadline.
        for status in (130, 137, 143):
            with self.subTest(status=status):
                result = self.run_setup("chromium", results=(status, 0), text=DNS)
                self.assertEqual(result.returncode, status)
                self.assertEqual([r["timed_out"] for r in records(result.stdout)], [False])
                self.assertNotIn("::error", result.stdout)
        self.assertEqual(self.calls("sleep"), [])

    def test_real_deadline_terminates_a_blocked_attempt(self):
        started = time.monotonic()
        result = self.run_setup("chromium-deps", REAL_TIMEOUT=self.real_timeout, BLOCK_SETUP="1",
                                CI_SETUP_ATTEMPT_SECONDS="1", CI_SETUP_KILL_AFTER_SECONDS="1",
                                CI_SETUP_MAX_ATTEMPTS="1")
        self.assertEqual(result.returncode, 124, result.stdout)
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual([r["timed_out"] for r in records(result.stdout)], [True])

    def test_commands_share_one_attempt_deadline(self):
        # Update uses the whole second; install must not get a fresh one.
        result = self.run_setup("poppler", SETUP_SECONDS="1.2", CI_SETUP_ATTEMPT_SECONDS="1",
                                CI_SETUP_MAX_ATTEMPTS="1")
        self.assertEqual(result.returncode, 124, result.stdout)
        self.assertEqual([c[-1] for c in self.calls("apt-get")], ["update"])

    def test_only_closed_setup_modes_are_accepted(self):
        for args in ((), ("npm test",), ("poppler", "unexpected"), ("--once", "npm test")):
            with self.subTest(args=args):
                result = self.run_setup(*args)
                self.assertEqual(result.returncode, 2)
        self.assertEqual(self.calls(), [])


BLOCKER = """#!/usr/bin/env python3
import os
from pathlib import Path
import signal
import sys
import time

signal.signal(signal.SIGTERM, signal.SIG_IGN)
# sudo resets the environment, so the pid file sits beside node_modules.
with open(Path(os.path.abspath(sys.argv[0])).parents[2] / "blocker", "w") as stream:
    stream.write(f"{os.getpid()} {os.getuid()}")
print("downloading slowly", flush=True)
# sleep-ok: simulates a download that never finishes
time.sleep(60)
"""


def passwordless_sudo():
    try:
        return subprocess.run(["sudo", "-n", "true"], capture_output=True, timeout=10).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


class PrivilegedDeadlineTests(unittest.TestCase):
    """The #859 release failure: root apt outlived a runner-owned timeout and held the log pipe."""

    def setUp(self):
        reason = None
        if os.getuid() == 0:
            reason = "needs a non-root user: root can kill root processes without the fix"
        elif not passwordless_sudo():
            reason = "needs passwordless sudo"
        if reason:
            if os.environ.get("GITHUB_ACTIONS") == "true":
                self.fail(f"must run on the Linux CI runner: {reason}")
            self.skipTest(reason)

    def test_root_process_that_ignores_sigterm_is_killed_at_the_deadline(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name)
        local = directory / "node_modules/.bin"
        local.mkdir(parents=True)
        (local / "playwright").write_text(BLOCKER)
        (local / "playwright").chmod(0o755)
        pid_file = directory / "blocker"
        # Runs before the directory cleanup, so a fixed script cannot hide a leak.
        self.addCleanup(self.kill_leftover, pid_file)
        started = time.monotonic()
        result = subprocess.run(
            ["bash", str(SCRIPT), "chromium-deps"],
            cwd=directory,
            env={**os.environ, "CI_SETUP_ATTEMPT_SECONDS": "2",
                 "CI_SETUP_KILL_AFTER_SECONDS": "1", "CI_SETUP_MAX_ATTEMPTS": "1"},
            capture_output=True,
            text=True,
            timeout=30,
        )
        elapsed = time.monotonic() - started
        pid, uid = (int(field) for field in pid_file.read_text().split())
        self.assertEqual(uid, 0, "the fixture must run as root to reproduce the failure")
        self.assertIn("downloading slowly", result.stdout)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual([r["timed_out"] for r in records(result.stdout)], [True], result.stdout)
        self.assertLess(elapsed, 10, result.stdout)
        self.assertFalse(self.alive(pid), "the root process outlived the deadline")

    @staticmethod
    def alive(pid):
        try:
            state = Path(f"/proc/{pid}/status").read_text()
        except FileNotFoundError:
            return False
        return not re.search(r"^State:\s+Z", state, re.M)

    def kill_leftover(self, pid_file):
        if pid_file.exists():
            pid = pid_file.read_text().split()[0]
            subprocess.run(["sudo", "-n", "kill", "-9", pid], capture_output=True)


class WorkflowContractTests(unittest.TestCase):
    def test_browser_jobs_run_in_the_image_and_install_nothing(self):
        # The image holds the browsers and Poppler. A run-time install would
        # bring back the live mirror download that failed the #859 release.
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        for job_id in ("e2e-shard",):
            with self.subTest(job=job_id):
                job = jobs[job_id]
                self.assertRegex(job["container"]["image"], r"^ghcr\.io/rhionin/stockbot-e2e@sha256:[0-9a-f]{64}$")
                for step in job["steps"]:
                    self.assertNotIn("ci-browser-setup.sh", step.get("run", ""), step["name"])
                    self.assertNotIn("playwright install", step.get("run", ""), step["name"])
        contract = next(s for s in jobs["shell"]["steps"] if s.get("name") == "Browser setup recovery contract")
        self.assertIn("python3 scripts/ci_browser_setup_test.py", contract["run"])
        self.assertEqual(jobs["e2e-shard"]["defaults"]["run"]["working-directory"], "frontend")
        # The ordered shard runs Playwright twice; the second run needs the
        # first run's killed servers reaped.
        self.assertIn("--init", jobs["e2e-shard"]["container"]["options"].split())

    def test_every_playwright_run_serves_a_build_made_earlier_in_the_job(self):
        # Without both, Playwright falls back to the Vite dev server, which
        # compiles each page on its first request and slows the first spec.
        job = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]["e2e-shard"]
        steps = job["steps"]
        build = next((i for i, s in enumerate(steps) if s.get("run") == "npx vite build"), None)
        self.assertIsNotNone(build, "e2e-shard must build the web app")
        runs = [i for i, s in enumerate(steps) if "npx playwright test" in s.get("run", "")]
        self.assertTrue(runs)
        for i in runs:
            with self.subTest(step=steps[i]["name"]):
                self.assertGreater(i, build)
                self.assertNotIn("if", steps[build], "the build must run on every shard")
                env = {**job.get("env", {}), **steps[i].get("env", {})}
                self.assertEqual(str(env.get("E2E_PREBUILT_WEB")), "1")
        config = (ROOT / "frontend/playwright.config.ts").read_text()
        self.assertIn("E2E_PREBUILT_WEB", config)
        self.assertIn("vite preview", config)

    def test_every_job_has_a_deadline(self):
        # Without one, a hung step holds the release for GitHub's six-hour default.
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        for job_id, job in jobs.items():
            if "uses" in job:
                continue
            with self.subTest(job=job_id):
                self.assertIsInstance(job.get("timeout-minutes"), int)
                self.assertLessEqual(job["timeout-minutes"], 60)

    def test_denver_runs_gate_the_published_image(self):
        # Each Denver run lives inside a job that already runs. It must keep its
        # time zone, match a matrix entry that exists, and sit upstream of the
        # image publish, or a UTC-only bug ships.
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        upstream, todo = set(), list(jobs["docker-publish"]["needs"])
        while todo:
            job_id = todo.pop()
            if job_id not in upstream:
                upstream.add(job_id)
                needs = jobs[job_id].get("needs", [])
                todo.extend([needs] if isinstance(needs, str) else needs)
        runs = {
            "go-shard": "Run every Go package under America/Denver",
            "frontend": "Run tests under America/Denver",
            "e2e-shard": "Run shopping-list under America/Denver",
        }
        for job_id, name in runs.items():
            with self.subTest(job=job_id):
                self.assertIn(job_id, upstream)
                step = next(step for step in jobs[job_id]["steps"] if step["name"] == name)
                self.assertEqual(step["env"]["TZ"], "America/Denver")
                condition = step.get("if")
                if condition:
                    shard = re.fullmatch(r"matrix\.shard == '([^']+)'", condition)
                    self.assertIsNotNone(shard, condition)
                    self.assertIn(shard.group(1), jobs[job_id]["strategy"]["matrix"]["shard"])

    def test_test_commands_remain_direct_and_unchanged(self):
        jobs = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]
        expected = {
            ("go-shard", "Run every Go package under America/Denver"): "go test ./...",
            ("frontend", "Run tests under America/Denver"): "npx vitest --run --reporter=dot",
            ("e2e-shard", "Run shopping-list under America/Denver"): "npx playwright test e2e/shopping-list.spec.ts",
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
