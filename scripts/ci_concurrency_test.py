#!/usr/bin/env python3
"""Who may cancel whom in the CI workflow.

The concurrency expressions are evaluated against made-up event contexts, so a
rewrite that keeps the behaviour passes and one that lets a push cancel a
release fails.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent
CI = ROOT / ".github" / "workflows" / "ci.yml"


class Context(dict):
    def __missing__(self, key: str) -> str:
        return ""


def render(template: str, ctx: dict[str, Any]) -> str:
    """Fill each ${{ }} with the subset of GitHub expressions CI uses (&&, ||, ==)."""
    values = Context(ctx)

    def one(match: re.Match[str]) -> str:
        py = " ".join(match.group(1).split())
        py = re.sub(r"\bgithub\.[A-Za-z0-9_.\-]+", lambda m: f"values[{m.group(0)!r}]", py)
        py = py.replace("&&", " and ").replace("||", " or ")
        result = eval(py, {"__builtins__": {}}, {"values": values})  # noqa: S307 - our own workflow text
        if isinstance(result, bool):
            return "true" if result else "false"
        return str(result)

    return re.sub(r"\$\{\{(.*?)\}\}", one, str(template))


def pr_run(number: int, run_id: int) -> dict[str, Any]:
    return {"github.event_name": "pull_request", "github.event.pull_request.number": number, "github.run_id": run_id}


def release_run(run_id: int) -> dict[str, Any]:
    # A workflow_call run sees its caller's event: release.yml runs on push.
    return {"github.event_name": "push", "github.run_id": run_id}


def manual_run(run_id: int) -> dict[str, Any]:
    return {"github.event_name": "workflow_dispatch", "github.run_id": run_id}


class CiConcurrencyTest(unittest.TestCase):
    concurrency = yaml.safe_load(CI.read_text(encoding="utf-8"))["concurrency"]

    def group(self, ctx: dict[str, Any]) -> str:
        return render(self.concurrency["group"], ctx)

    def cancels(self, ctx: dict[str, Any]) -> bool:
        return render(self.concurrency["cancel-in-progress"], ctx) == "true"

    def test_a_new_push_to_a_pull_request_cancels_its_older_run(self) -> None:
        self.assertEqual(self.group(pr_run(42, 100)), self.group(pr_run(42, 101)))
        self.assertTrue(self.cancels(pr_run(42, 101)))

    def test_different_pull_requests_never_cancel_each_other(self) -> None:
        self.assertNotEqual(self.group(pr_run(42, 100)), self.group(pr_run(43, 101)))

    def test_releases_are_never_cancelled_or_queued_behind_each_other(self) -> None:
        self.assertNotEqual(self.group(release_run(200)), self.group(release_run(201)))
        self.assertFalse(self.cancels(release_run(201)))

    def test_a_release_and_a_pull_request_never_share_a_group(self) -> None:
        # A run id that happens to equal a PR number must not collide either.
        self.assertNotEqual(self.group(release_run(42)), self.group(pr_run(42, 300)))

    def test_manual_runs_are_never_cancelled(self) -> None:
        self.assertNotEqual(self.group(manual_run(400)), self.group(manual_run(401)))
        self.assertFalse(self.cancels(manual_run(401)))


if __name__ == "__main__":
    unittest.main()
