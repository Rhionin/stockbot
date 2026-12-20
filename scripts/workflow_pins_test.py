#!/usr/bin/env python3
"""Every third-party action runs at a fixed commit, so a moved tag cannot change CI.

Dependabot (github-actions ecosystem) bumps the pinned commits and their
version comments.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path
from typing import Any, Iterator

import yaml

ROOT = Path(__file__).resolve().parent.parent
FILES = sorted((ROOT / ".github" / "workflows").glob("*.yml")) + sorted((ROOT / ".github" / "actions").rglob("*.yml"))
PINNED = re.compile(r"^[^@\s]+@[0-9a-f]{40}$")


def uses_refs(node: Any) -> Iterator[str]:
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "uses" and isinstance(value, str):
                yield value
            else:
                yield from uses_refs(value)
    elif isinstance(node, list):
        for item in node:
            yield from uses_refs(item)


def unpinned(ref: str) -> bool:
    # Local actions and reusable workflows in this repository need no pin.
    return not ref.startswith("./") and not PINNED.match(ref)


class WorkflowPinsTest(unittest.TestCase):
    def test_every_external_action_is_pinned_to_a_full_commit(self) -> None:
        bad = [
            f"{path.relative_to(ROOT)}: {ref}"
            for path in FILES
            for ref in uses_refs(yaml.safe_load(path.read_text(encoding="utf-8")))
            if unpinned(ref)
        ]
        self.assertEqual(bad, [], "pin these to a 40-character commit with a '# vX.Y.Z' comment")

    def test_the_check_tells_pinned_from_unpinned(self) -> None:
        self.assertTrue(unpinned("actions/checkout@v7"))
        self.assertTrue(unpinned("actions/checkout@3d3c42e"))
        self.assertTrue(unpinned("actions/checkout@main"))
        self.assertFalse(unpinned("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1"))
        self.assertFalse(unpinned("./.github/workflows/ci.yml"))
        self.assertFalse(unpinned("./.github/actions/claude-agent-setup"))

    def test_it_reads_composite_actions_too(self) -> None:
        self.assertIn(ROOT / ".github" / "actions" / "claude-agent-setup" / "action.yml", FILES)


if __name__ == "__main__":
    unittest.main()
