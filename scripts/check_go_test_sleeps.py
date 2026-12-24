#!/usr/bin/env python3
"""Guardrail against unexplained sleeps in tests and new test seams in production code.

Rejects `time.Sleep(` and a bare `<-time.After(` wait in `*_test.go` files, and
`time.sleep(` in `scripts/*_test.py`, unless the same line or the line above has
`//sleep-ok: <reason>` (Go) or `# sleep-ok: <reason>` (Python) with a non-empty
reason. Use the marker only where the sleep is the behaviour under test. A
`case <-time.After(d):` inside a select is not a bare wait.

Also compares package-level `var`s whose name ends in `Hook` or `ForTest` in
non-test `.go` files with the `hooks` baseline in
scripts/go_test_sleeps_baseline.json. That baseline may only shrink.

  scripts/check_go_test_sleeps.py [--root DIR] [--baseline FILE] [--write]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SKIP_DIRS = {".git", "node_modules", "vendor", "target", "dist", ".venv"}
GO_SLEEP_RE = re.compile(r"\btime\.Sleep\(")
GO_AFTER_RE = re.compile(r"<-\s*time\.After\(")
GO_SELECT_CASE_RE = re.compile(r"^\s*case\b")
GO_MARKER_RE = re.compile(r"//\s*sleep-ok:\s*\S")
PY_SLEEP_RE = re.compile(r"\btime\.sleep\(")
PY_MARKER_RE = re.compile(r"#\s*sleep-ok:\s*\S")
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


def py_test_files(root: Path):
    for path in sorted((root / "scripts").glob("*_test.py")):
        yield path, path.relative_to(root).as_posix()


def unmarked_lines(text: str, marker: re.Pattern[str], comment: str, hit) -> list[int]:
    """Return 1-based numbers of lines `hit` flags without a marker on them or just above."""
    lines = text.splitlines()
    found: list[int] = []
    for i, line in enumerate(lines):
        code = line.split(comment, 1)[0]
        if not hit(code):
            continue
        if marker.search(line) or (i > 0 and marker.search(lines[i - 1])):
            continue
        found.append(i + 1)
    return found


def go_wait(code: str) -> bool:
    return bool(GO_SLEEP_RE.search(code)) or (
        bool(GO_AFTER_RE.search(code)) and not GO_SELECT_CASE_RE.match(code)
    )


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
    sleeps: list[str] = []
    hooks: dict[str, list[str]] = {}
    for path, rel in go_files(root):
        text = path.read_text(encoding="utf-8", errors="replace")
        if rel.endswith("_test.go"):
            for n in unmarked_lines(text, GO_MARKER_RE, "//", go_wait):
                sleeps.append(
                    f"{rel}:{n}: fixed wait in a test. Wait on a channel, a fake clock or a poll "
                    "helper instead, or add `//sleep-ok: <reason>` where the wait is the behaviour under test."
                )
        else:
            found = seam_vars(text)
            if found:
                hooks[rel] = found
    for path, rel in py_test_files(root):
        text = path.read_text(encoding="utf-8", errors="replace")
        for n in unmarked_lines(text, PY_MARKER_RE, "#", lambda c: bool(PY_SLEEP_RE.search(c))):
            sleeps.append(
                f"{rel}:{n}: time.sleep in a test. Wait on the real condition instead, "
                "or add `# sleep-ok: <reason>` where the wait is the behaviour under test."
            )
    return {"sleeps": sleeps, "hooks": hooks}


def compare(current: dict, baseline: dict) -> tuple[list[str], list[str]]:
    """Return (failures, shrink notices)."""
    failures: list[str] = list(current["sleeps"])
    shrinks: list[str] = []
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
        args.baseline.write_text(json.dumps({"hooks": current["hooks"]}, indent=2, sort_keys=True) + "\n")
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
