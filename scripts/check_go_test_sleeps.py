#!/usr/bin/env python3
"""Guardrail against new sleeps in Go tests and new test seams in production code.

Counts `time.Sleep(` calls per `*_test.go` file and package-level `var`s whose
name ends in `Hook` or `ForTest` in non-test `.go` files, and compares them
with scripts/go_test_sleeps_baseline.json. Both baselines may only shrink:
when a count drops, lower the baseline in the same change.

  scripts/check_go_test_sleeps.py [--root DIR] [--baseline FILE] [--write]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SKIP_DIRS = {".git", "node_modules", "vendor", "target", "dist", ".venv"}
SLEEP_RE = re.compile(r"\btime\.Sleep\(")
VAR_SINGLE_RE = re.compile(r"^var\s+(\w+)\b")
VAR_BLOCK_START_RE = re.compile(r"^var\s*\(\s*$")
VAR_BLOCK_NAME_RE = re.compile(r"^\t(\w+)\b")
SEAM_SUFFIXES = ("Hook", "ForTest")
DEFAULT_BASELINE = Path(__file__).resolve().parent / "go_test_sleeps_baseline.json"


def go_files(root: Path):
    for path in sorted(root.rglob("*.go")):
        rel = path.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        yield path, rel.as_posix()


def count_sleeps(text: str) -> int:
    return sum(len(SLEEP_RE.findall(line.split("//", 1)[0])) for line in text.splitlines())


def seam_vars(text: str) -> list[str]:
    names: list[str] = []
    in_block = False
    for line in text.splitlines():
        if in_block:
            if line.startswith(")"):
                in_block = False
                continue
            m = VAR_BLOCK_NAME_RE.match(line)
            if m:
                names.append(m.group(1))
            continue
        if VAR_BLOCK_START_RE.match(line):
            in_block = True
            continue
        m = VAR_SINGLE_RE.match(line)
        if m:
            names.append(m.group(1))
    return sorted(n for n in names if n.endswith(SEAM_SUFFIXES))


def scan(root: Path) -> dict:
    sleeps: dict[str, int] = {}
    hooks: dict[str, list[str]] = {}
    for path, rel in go_files(root):
        text = path.read_text(encoding="utf-8", errors="replace")
        if rel.endswith("_test.go"):
            n = count_sleeps(text)
            if n:
                sleeps[rel] = n
        else:
            found = seam_vars(text)
            if found:
                hooks[rel] = found
    return {"sleeps": sleeps, "hooks": hooks}


def compare(current: dict, baseline: dict) -> tuple[list[str], list[str]]:
    """Return (failures, shrink notices)."""
    failures: list[str] = []
    shrinks: list[str] = []
    base_sleeps = baseline.get("sleeps", {})
    for rel, n in sorted(current["sleeps"].items()):
        allowed = base_sleeps.get(rel)
        if allowed is None:
            failures.append(
                f"{rel}: {n} time.Sleep call(s) in a test file that has none in the baseline. "
                "Wait on a channel, a fake clock or a poll helper instead."
            )
        elif n > allowed:
            failures.append(
                f"{rel}: {n} time.Sleep calls, baseline allows {allowed}. "
                "Remove the new sleep instead of raising the baseline."
            )
        elif n < allowed:
            shrinks.append(f"{rel}: sleeps dropped from {allowed} to {n}")
    for rel, allowed in sorted(base_sleeps.items()):
        if rel not in current["sleeps"]:
            shrinks.append(f"{rel}: sleeps dropped from {allowed} to 0")

    base_hooks = baseline.get("hooks", {})
    for rel, names in sorted(current["hooks"].items()):
        allowed_names = set(base_hooks.get(rel, []))
        for name in names:
            if name not in allowed_names:
                failures.append(
                    f"{rel}: new package-level var {name} is a test seam in production code. "
                    "Pass the dependency in through the constructor or a struct field instead."
                )
        for name in sorted(allowed_names - set(names)):
            shrinks.append(f"{rel}: hook var {name} was removed")
    for rel, names in sorted(base_hooks.items()):
        if rel not in current["hooks"]:
            for name in names:
                shrinks.append(f"{rel}: hook var {name} was removed")
    return failures, shrinks


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--baseline", type=Path, default=DEFAULT_BASELINE)
    parser.add_argument("--write", action="store_true", help="rewrite the baseline from the tree")
    args = parser.parse_args(argv)

    current = scan(args.root)
    if args.write:
        args.baseline.write_text(json.dumps(current, indent=2, sort_keys=True) + "\n")
        return 0
    baseline = json.loads(args.baseline.read_text())
    failures, shrinks = compare(current, baseline)
    for msg in failures:
        print(f"FAIL {msg}", file=sys.stderr)
    if shrinks and not failures:
        for msg in shrinks:
            print(f"LOWER {msg}", file=sys.stderr)
        print(
            "The baseline is out of date. Run scripts/check_go_test_sleeps.py --write "
            "and commit scripts/go_test_sleeps_baseline.json.",
            file=sys.stderr,
        )
        return 1
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
