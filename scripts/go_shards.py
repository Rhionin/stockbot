#!/usr/bin/env python3
"""Split Go packages into CI shards of about equal race-test time.

  go list ./... | python3 scripts/go_shards.py --shard 2/3   # that shard's packages
  go list ./... | python3 scripts/go_shards.py --check 3     # fail unless every package lands in exactly one shard

Packages are placed slowest first, each into the shard with the least time so
far. A package missing from WEIGHTS counts as DEFAULT_WEIGHT; it still runs,
only the balance gets worse.
"""

from __future__ import annotations

import argparse
import sys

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


def weight(pkg: str) -> float:
    return WEIGHTS.get(pkg.removeprefix(MODULE), DEFAULT_WEIGHT)


def assign(packages: list[str], shards: int) -> list[list[str]]:
    """Every package in exactly one shard; the same input always gives the same split."""
    if shards < 1:
        raise ValueError("need at least one shard")
    unique = sorted(set(packages))
    buckets: list[list[str]] = [[] for _ in range(shards)]
    totals = [0.0] * shards
    for pkg in sorted(unique, key=lambda p: (-weight(p), p)):
        i = min(range(shards), key=lambda s: (totals[s], s))
        buckets[i].append(pkg)
        totals[i] += weight(pkg)
    return [sorted(b) for b in buckets]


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
        print("\n".join(assign(packages, total)[index - 1]))
        return 0

    shards = assign(packages, args.check)
    placed = [p for shard in shards for p in shard]
    missing = sorted(set(packages) - set(placed))
    doubled = sorted({p for p in placed if placed.count(p) > 1})
    if missing or doubled:
        print(f"missing: {missing} doubled: {doubled}", file=sys.stderr)
        return 1
    for i, shard in enumerate(shards, 1):
        print(f"shard {i}/{args.check}: {len(shard)} packages, ~{sum(map(weight, shard)):.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
