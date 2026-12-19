#!/usr/bin/env python3
"""The Go shard split runs every package exactly once, in balanced shards."""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import go_shards  # noqa: E402

SCRIPT = Path(__file__).resolve().parent / "go_shards.py"
M = go_shards.MODULE


def run(args: list[str], stdin: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(SCRIPT), *args], input=stdin, capture_output=True, text=True)


# Today's heavy packages plus small and brand-new ones the weights never heard of.
PACKAGES = [M + p for p in go_shards.WEIGHTS] + [M + f"internal/new{i}" for i in range(25)] + [M + "cmd/hub"]


class AssignTest(unittest.TestCase):
    def test_every_package_lands_in_exactly_one_shard(self) -> None:
        for shards in (1, 2, 3, 4):
            placed = [p for shard in go_shards.assign(PACKAGES, shards) for p in shard]
            self.assertCountEqual(placed, PACKAGES, f"{shards} shards")

    def test_a_package_listed_twice_still_runs_once(self) -> None:
        placed = [p for shard in go_shards.assign(PACKAGES + PACKAGES[:3], 3) for p in shard]
        self.assertCountEqual(placed, PACKAGES)

    def test_the_split_does_not_depend_on_input_order(self) -> None:
        self.assertEqual(go_shards.assign(PACKAGES, 3), go_shards.assign(list(reversed(PACKAGES)), 3))

    def test_the_slowest_packages_go_to_different_shards(self) -> None:
        shards = go_shards.assign(PACKAGES, 3)
        homes = {next(i for i, s in enumerate(shards) if M + p in s) for p in ("internal/server", "internal/app", "internal/scan")}
        self.assertEqual(len(homes), 3)

    def test_no_shard_carries_much_more_than_its_share(self) -> None:
        shards = go_shards.assign(PACKAGES, 3)
        totals = [sum(map(go_shards.weight, s)) for s in shards]
        floor = max(go_shards.weight(p) for p in PACKAGES)  # one package cannot be split
        self.assertLessEqual(max(totals), max(floor, sum(totals) / 3) * 1.15)


class CommandLineTest(unittest.TestCase):
    stdin = "\n".join(PACKAGES) + "\n"

    def test_the_shards_printed_one_by_one_add_up_to_every_package(self) -> None:
        printed = []
        for i in (1, 2, 3):
            result = run(["--shard", f"{i}/3"], self.stdin)
            self.assertEqual(result.returncode, 0, result.stderr)
            printed += result.stdout.split()
        self.assertCountEqual(printed, PACKAGES)

    def test_check_passes_for_a_full_split(self) -> None:
        result = run(["--check", "3"], self.stdin)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.count("shard "), 3)

    def test_refuses_an_empty_package_list(self) -> None:
        self.assertNotEqual(run(["--shard", "1/3"], "").returncode, 0)

    def test_refuses_a_shard_out_of_range(self) -> None:
        for bad in ("0/3", "4/3", "two"):
            self.assertNotEqual(run(["--shard", bad], self.stdin).returncode, 0, bad)


if __name__ == "__main__":
    unittest.main()
