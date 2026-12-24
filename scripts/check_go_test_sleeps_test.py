#!/usr/bin/env python3
"""Tests for scripts/check_go_test_sleeps.py."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import check_go_test_sleeps as guard

ROOT = Path(__file__).resolve().parent.parent
SLEEP = "time." + "Sleep(time.Millisecond)"
PY_SLEEP = "time." + "sleep(1)"
SCRIPT = ROOT / "scripts" / "check_go_test_sleeps.py"


def go_test(body: str) -> str:
    return "package x\n\nfunc TestA(t *testing.T) {\n" + body + "}\n"


def run_guard(files: dict[str, str], baseline: dict | None = None) -> tuple[int, str]:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for rel, text in files.items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        base = root / "baseline.json"
        base.write_text(json.dumps(baseline or {"hooks": {}}))
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--root", str(root), "--baseline", str(base)],
            capture_output=True,
            text=True,
        )
    return proc.returncode, proc.stderr


class GoSleepTests(unittest.TestCase):
    def test_bare_sleep_fails_naming_file_and_line(self) -> None:
        code, err = run_guard({"pkg/new_test.go": go_test("\t" + SLEEP + "\n")})
        self.assertEqual(code, 1)
        self.assertIn("pkg/new_test.go:4:", err)

    def test_marker_with_reason_passes_on_same_line_or_line_above(self) -> None:
        same = go_test("\t" + SLEEP + " //sleep-ok: the delay is what is measured\n")
        above = go_test("\t//sleep-ok: the delay is what is measured\n\t" + SLEEP + "\n")
        for text in (same, above):
            code, err = run_guard({"pkg/a_test.go": text})
            self.assertEqual((code, err), (0, ""))

    def test_empty_reason_fails(self) -> None:
        for marker in ("//sleep-ok:", "//sleep-ok:   "):
            code, err = run_guard({"pkg/a_test.go": go_test("\t" + SLEEP + " " + marker + "\n")})
            self.assertEqual(code, 1)
            self.assertIn("pkg/a_test.go:4:", err)

    def test_marker_two_lines_up_does_not_count(self) -> None:
        text = go_test("\t//sleep-ok: reason\n\tx := 1\n\t" + SLEEP + "\n")
        code, _ = run_guard({"pkg/a_test.go": text})
        self.assertEqual(code, 1)

    def test_bare_time_after_fails(self) -> None:
        code, err = run_guard({"pkg/a_test.go": go_test("\t<-time.After(time.Second)\n")})
        self.assertEqual(code, 1)
        self.assertIn("pkg/a_test.go:4:", err)

    def test_time_after_as_select_case_passes(self) -> None:
        body = "\tselect {\n\tcase <-done:\n\tcase <-time.After(time.Second):\n\t\tt.Fatal(1)\n\t}\n"
        code, err = run_guard({"pkg/a_test.go": go_test(body)})
        self.assertEqual((code, err), (0, ""))

    def test_commented_sleep_and_non_test_files_are_ignored(self) -> None:
        files = {
            "pkg/a_test.go": "// " + SLEEP + "\n",
            "pkg/a.go": "package x\n\nfunc f() {\n\t" + SLEEP + "\n}\n",
        }
        code, _ = run_guard(files)
        self.assertEqual(code, 0)


class PythonSleepTests(unittest.TestCase):
    def test_bare_sleep_fails_naming_file_and_line(self) -> None:
        code, err = run_guard({"scripts/x_test.py": "import time\n" + PY_SLEEP + "\n"})
        self.assertEqual(code, 1)
        self.assertIn("scripts/x_test.py:2:", err)

    def test_marker_with_reason_passes_on_same_line_or_line_above(self) -> None:
        same = "import time\n" + PY_SLEEP + "  # sleep-ok: simulates a slow child\n"
        above = "import time\n# sleep-ok: simulates a slow child\n" + PY_SLEEP + "\n"
        for text in (same, above):
            code, err = run_guard({"scripts/x_test.py": text})
            self.assertEqual((code, err), (0, ""))

    def test_empty_reason_fails(self) -> None:
        code, err = run_guard({"scripts/x_test.py": "# sleep-ok:\n" + PY_SLEEP + "\n"})
        self.assertEqual(code, 1)
        self.assertIn("scripts/x_test.py:2:", err)

    def test_only_test_files_in_scripts_are_checked(self) -> None:
        code, _ = run_guard({"scripts/tool.py": PY_SLEEP + "\n"})
        self.assertEqual(code, 0)


class HookTests(unittest.TestCase):
    def test_new_hook_var_fails(self) -> None:
        code, msgs = run_guard(
            {"pkg/a.go": "package x\n\nvar sendHook func()\n"}, {"hooks": {}}
        )
        self.assertEqual(code, 1)
        self.assertIn("sendHook", msgs)

    def test_for_test_var_in_block_fails(self) -> None:
        text = "package x\n\nvar (\n\tclockForTest = 1\n\tplain = 2\n)\n"
        code, msgs = run_guard({"pkg/a.go": text}, {"hooks": {}})
        self.assertEqual(code, 1)
        self.assertIn("clockForTest", msgs)

    def test_listed_hook_passes_and_removal_asks_to_lower(self) -> None:
        base = {"hooks": {"pkg/a.go": ["sendHook"]}}
        code, _ = run_guard({"pkg/a.go": "package x\n\nvar sendHook func()\n"}, base)
        self.assertEqual(code, 0)
        code, msgs = run_guard({"pkg/a.go": "package x\n"}, base)
        self.assertEqual(code, 1)
        self.assertIn("removed", msgs)

    def test_other_vars_and_test_files_are_ignored(self) -> None:
        files = {
            "pkg/a.go": "package x\n\nvar plain func()\nfunc f() {\n\tvar localHook int\n}\n",
            "pkg/a_test.go": "package x\n\nvar fakeHook func()\n",
        }
        code, _ = run_guard(files, {"hooks": {}})
        self.assertEqual(code, 0)


class RepoTests(unittest.TestCase):
    def test_real_repo_matches_committed_baseline(self) -> None:
        baseline = json.loads(guard.DEFAULT_BASELINE.read_text())
        failures, shrinks = guard.compare(guard.scan(ROOT), baseline)
        self.assertEqual(failures + shrinks, [])
        self.assertEqual(guard.main([]), 0)


if __name__ == "__main__":
    unittest.main()
