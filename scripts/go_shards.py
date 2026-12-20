#!/usr/bin/env python3
"""Split Go packages into CI shards of about equal race-test time.

  go list ./... | python3 scripts/go_shards.py --shard 2/3   # that shard's entries
  go list ./... | python3 scripts/go_shards.py --check 3     # fail unless every package lands in exactly one shard

Packages are placed slowest first, each into the shard with the least time so
far. A package missing from WEIGHTS counts as DEFAULT_WEIGHT; it still runs,
only the balance gets worse.

A package in SPLIT is cut into pieces that are placed like any other entry. Its
top-level test names are dealt round-robin into pieces 1..N. Pieces 1..N-1 run
with -run '^(A|B)$'; the last piece runs with -skip of every name in the other
pieces, so a test the parser missed still runs, once.

--shard prints one line per entry: a bare package path, or
"<pkg>\t-run\t<regex>" / "<pkg>\t-skip\t<regex>".
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import NamedTuple

MODULE = "github.com/Rhionin/stockbot/"

# Seconds under `go test -race -shuffle=on -coverpkg=<all>` on a 4-core runner
# (2026-12-19). Refresh by running that command over ./... and reading the
# "ok <pkg> <time>" lines; only packages above a few seconds matter.
WEIGHTS: dict[str, float] = {
    "internal/server": 279,
    "internal/app": 211,
    "internal/scan": 102,
    "internal/history": 83,
    "internal/devicingest": 58,
    "internal/product": 46,
    "cmd/server": 44,
    "internal/inventory": 37,
    "internal/auth": 37,
    "internal/events": 25,
    "internal/backup": 25,
    "internal/cart": 15,
    "internal/shopping": 12,
    "internal/tenant": 9,
    "internal/group": 8,
    "internal/push": 8,
    "internal/store": 8,
    "internal/trip": 7,
}
DEFAULT_WEIGHT = 3.0

# Packages too slow for one shard, and how many pieces to cut each into.
SPLIT: dict[str, int] = {"internal/server": 3}

REPO_ROOT = Path(__file__).resolve().parent.parent
TEST_FUNC = re.compile(r"^func ((?:Test|Fuzz|Example)\w*)\(", re.MULTILINE)


class Entry(NamedTuple):
    pkg: str
    flag: str = ""  # "", "-run" or "-skip"
    regex: str = ""

    def line(self) -> str:
        return f"{self.pkg}\t{self.flag}\t{self.regex}" if self.flag else self.pkg


def weight(pkg: str) -> float:
    return WEIGHTS.get(pkg.removeprefix(MODULE), DEFAULT_WEIGHT)


def test_names(pkg: str, root: Path = REPO_ROOT) -> list[str]:
    """Sorted top-level test, fuzz and example names in the package's _test.go files."""
    directory = root / pkg.removeprefix(MODULE)
    names: set[str] = set()
    for path in directory.glob("*_test.go"):
        names.update(TEST_FUNC.findall(path.read_text(encoding="utf-8", errors="replace")))
    names.discard("TestMain")
    return sorted(names)


def pieces(pkg: str, count: int, root: Path = REPO_ROOT) -> list[Entry]:
    """Cut one package into count entries that together run each of its tests once."""
    names = test_names(pkg, root)
    if count < 2 or len(names) < count:
        return [Entry(pkg)]
    dealt = [names[i::count] for i in range(count)]
    entries = [Entry(pkg, "-run", "^(" + "|".join(d) + ")$") for d in dealt[:-1]]
    skipped = [n for d in dealt[:-1] for n in d]
    entries.append(Entry(pkg, "-skip", "^(" + "|".join(skipped) + ")$"))
    return entries


def entry_weight(entry: Entry) -> float:
    count = SPLIT.get(entry.pkg.removeprefix(MODULE), 1) if entry.flag else 1
    return weight(entry.pkg) / count


def expand(packages: list[str], root: Path = REPO_ROOT) -> list[Entry]:
    entries: list[Entry] = []
    for pkg in sorted(set(packages)):
        count = SPLIT.get(pkg.removeprefix(MODULE), 1)
        entries.extend(pieces(pkg, count, root) if count > 1 else [Entry(pkg)])
    return entries


def assign(packages: list[str], shards: int, root: Path = REPO_ROOT) -> list[list[Entry]]:
    """Every package, or every piece of a split package, in exactly one shard; the same input always gives the same split."""
    if shards < 1:
        raise ValueError("need at least one shard")
    buckets: list[list[Entry]] = [[] for _ in range(shards)]
    totals = [0.0] * shards
    holding: dict[str, set[int]] = {}
    for entry in sorted(expand(packages, root), key=lambda e: (-entry_weight(e), e)):
        # Pieces of one package run one after another inside a shard, while bare
        # packages run in parallel, so two pieces in a shard cost their full sum.
        taken = holding.setdefault(entry.pkg, set()) if entry.flag else set()
        free = [s for s in range(shards) if s not in taken] or list(range(shards))
        i = min(free, key=lambda s: (totals[s], s))
        taken.add(i)
        buckets[i].append(entry)
        totals[i] += entry_weight(entry)
    return [sorted(b) for b in buckets]


def check_pieces(entries: list[Entry]) -> list[str]:
    """Problems with how split packages were cut: pieces must be disjoint, and -skip must be their union."""
    problems = []
    by_pkg: dict[str, list[Entry]] = {}
    for e in entries:
        if e.flag:
            by_pkg.setdefault(e.pkg, []).append(e)
    for pkg, group in by_pkg.items():
        runs = [set(e.regex[2:-2].split("|")) for e in group if e.flag == "-run"]
        skips = [set(e.regex[2:-2].split("|")) for e in group if e.flag == "-skip"]
        union = set().union(*runs) if runs else set()
        if len(skips) != 1 or sum(map(len, runs)) != len(union) or skips[0] != union:
            problems.append(f"{pkg}: pieces overlap or the -skip piece does not match the -run pieces")
    return problems


def parse_shard(text: str) -> tuple[int, int]:
    try:
        index, total = (int(x) for x in text.split("/"))
    except ValueError:
        raise argparse.ArgumentTypeError(f"shard must look like 2/3, got {text!r}") from None
    if not 1 <= index <= total:
        raise argparse.ArgumentTypeError(f"shard {text!r} is out of range")
    return index, total


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--shard", type=parse_shard, help="print the packages of shard I/N")
    group.add_argument("--check", type=int, metavar="N", help="check that N shards cover every package once")
    args = parser.parse_args(argv)

    packages = [line.strip() for line in sys.stdin if line.strip()]
    if not packages:
        print("no packages on stdin", file=sys.stderr)
        return 1

    if args.shard:
        index, total = args.shard
        print("\n".join(e.line() for e in assign(packages, total)[index - 1]))
        return 0

    shards = assign(packages, args.check)
    placed_entries = [e for shard in shards for e in shard]
    placed = [e.pkg for e in placed_entries]
    missing = sorted(set(packages) - set(placed))
    whole = [e.pkg for e in placed_entries if not e.flag]
    doubled = sorted({p for p in whole if whole.count(p) > 1})
    problems = check_pieces(placed_entries)
    if missing or doubled or problems:
        print(f"missing: {missing} doubled: {doubled} {problems}", file=sys.stderr)
        return 1
    for i, shard in enumerate(shards, 1):
        print(f"shard {i}/{args.check}: {len(shard)} entries, ~{sum(map(entry_weight, shard)):.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
