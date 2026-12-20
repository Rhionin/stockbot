#!/usr/bin/env python3
"""Tests for scripts/check_go_test_sleeps.py."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import check_go_test_sleeps as guard

ROOT = Path(__file__).resolve().parent.parent
SLEEP_TEST = "package x\n\nfunc TestA(t *testing.T) {\n\ttime.Sleep(time.Millisecond)\n}\n"


def run_guard(files: dict[str, str], baseline: dict) -> tuple[int, list[str]]:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for rel, text in files.items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        failures, shrinks = guard.compare(guard.scan(root), baseline)
    return (1 if failures or shrinks else 0), failures + shrinks


class SleepTests(unittest.TestCase):
    def test_sleep_in_unlisted_file_fails(self) -> None:
        code, msgs = run_guard({"pkg/new_test.go": SLEEP_TEST}, {"sleeps": {}, "hooks": {}})
        self.assertEqual(code, 1)
        self.assertIn("pkg/new_test.go", msgs[0])

    def test_count_above_baseline_fails(self) -> None:
        text = SLEEP_TEST + "func TestB(t *testing.T) {\n\ttime.Sleep(1)\n}\n"
        code, msgs = run_guard({"pkg/a_test.go": text}, {"sleeps": {"pkg/a_test.go": 1}})
        self.assertEqual(code, 1)
        self.assertIn("baseline allows 1", msgs[0])

    def test_count_at_baseline_passes(self) -> None:
        code, _ = run_guard({"pkg/a_test.go": SLEEP_TEST}, {"sleeps": {"pkg/a_test.go": 1}})
        self.assertEqual(code, 0)

    def test_drop_below_baseline_asks_to_lower(self) -> None:
        code, msgs = run_guard(
            {"pkg/a_test.go": SLEEP_TEST}, {"sleeps": {"pkg/a_test.go": 3}}
        )
        self.assertEqual(code, 1)
        self.assertIn("dropped from 3 to 1", msgs[0])

    def test_removed_sleeps_ask_to_lower(self) -> None:
        code, msgs = run_guard(
            {"pkg/a_test.go": "package x\n"}, {"sleeps": {"pkg/a_test.go": 1}}
        )
        self.assertEqual(code, 1)
        self.assertIn("dropped from 1 to 0", msgs[0])

    def test_commented_sleep_is_ignored(self) -> None:
        code, _ = run_guard({"pkg/a_test.go": "// time.Sleep(1)\n"}, {"sleeps": {}})
        self.assertEqual(code, 0)


class HookTests(unittest.TestCase):
    def test_new_hook_var_fails(self) -> None:
        code, msgs = run_guard(
            {"pkg/a.go": "package x\n\nvar sendHook func()\n"}, {"sleeps": {}, "hooks": {}}
        )
        self.assertEqual(code, 1)
        self.assertIn("sendHook", msgs[0])

    def test_for_test_var_in_block_fails(self) -> None:
        text = "package x\n\nvar (\n\tclockForTest = 1\n\tplain = 2\n)\n"
        code, msgs = run_guard({"pkg/a.go": text}, {"hooks": {}})
        self.assertEqual(code, 1)
        self.assertIn("clockForTest", msgs[0])

    def test_listed_hook_passes_and_removal_asks_to_lower(self) -> None:
        base = {"hooks": {"pkg/a.go": ["sendHook"]}}
        code, _ = run_guard({"pkg/a.go": "package x\n\nvar sendHook func()\n"}, base)
        self.assertEqual(code, 0)
        code, msgs = run_guard({"pkg/a.go": "package x\n"}, base)
        self.assertEqual(code, 1)
        self.assertIn("removed", msgs[0])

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
