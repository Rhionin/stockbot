#!/usr/bin/env python3
"""The Go shard split runs every package exactly once, in balanced shards."""

from __future__ import annotations

import re
import subprocess
import sys
import tempfile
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
            placed = [e.pkg for shard in go_shards.assign(PACKAGES, shards) for e in shard if not e.flag]
            placed += sorted({e.pkg for shard in go_shards.assign(PACKAGES, shards) for e in shard if e.flag})
            self.assertCountEqual(placed, PACKAGES, f"{shards} shards")

    def test_a_package_listed_twice_still_runs_once(self) -> None:
        placed = {e.pkg for shard in go_shards.assign(PACKAGES + PACKAGES[:3], 3) for e in shard}
        self.assertEqual(placed, set(PACKAGES))

    def test_the_split_does_not_depend_on_input_order(self) -> None:
        self.assertEqual(go_shards.assign(PACKAGES, 3), go_shards.assign(list(reversed(PACKAGES)), 3))

    def test_the_slowest_packages_go_to_different_shards(self) -> None:
        shards = go_shards.assign(PACKAGES, 3)
        homes = {next(i for i, s in enumerate(shards) if any(e.pkg == M + p for e in s)) for p in ("internal/app", "internal/scan")}
        self.assertEqual(len(homes), 2)

    def test_each_shard_holds_one_piece_of_a_split_package(self) -> None:
        shards = go_shards.assign(PACKAGES, 3)
        for pkg in go_shards.SPLIT:
            per_shard = [sum(e.pkg == M + pkg and bool(e.flag) for e in s) for s in shards]
            self.assertEqual(per_shard, [1, 1, 1], pkg)

    def test_no_shard_carries_much_more_than_its_share(self) -> None:
        shards = go_shards.assign(PACKAGES, 3)
        totals = [sum(map(go_shards.entry_weight, s)) for s in shards]
        floor = max(go_shards.entry_weight(e) for e in go_shards.expand(PACKAGES))  # one package cannot be split
        self.assertLessEqual(max(totals), max(floor, sum(totals) / 3) * 1.15)


def write_package(root: Path, files: dict[str, str]) -> str:
    pkg = root / "internal" / "fx"
    pkg.mkdir(parents=True)
    for name, text in files.items():
        (pkg / name).write_text(text)
    return M + "internal/fx"


FIXTURE = {
    "a_test.go": "package fx\n\nfunc TestB(t *testing.T) {}\nfunc TestA(t *testing.T) {}\nfunc FuzzC(f *testing.F) {}\n",
    "b_test.go": "package fx\n\nfunc ExampleD() {}\nfunc TestAB(t *testing.T) {}\nfunc TestMain(m *testing.M) {}\n"
    "func (s *S) TestMethod() {}\nfunc TestE(t *testing.T) {}\nfunc TestF(t *testing.T) {}\n",
    "odd_test.go": "package fx\n\nfunc TestOdd[T any](t *testing.T) {}\nfunc  TestSpaced(t *testing.T) {}\n",
    "x.go": "package fx\n\nfunc TestNotATestFile() {}\n",
}


def names_in(entry: go_shards.Entry) -> set[str]:
    return set(entry.regex[2:-2].split("|"))


class SplitTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_every_test_runs_in_exactly_one_piece(self) -> None:
        pkg = write_package(self.root, FIXTURE)
        entries = go_shards.pieces(pkg, 3, self.root)
        self.assertEqual([e.flag for e in entries], ["-run", "-run", "-skip"])
        runs = [names_in(e) for e in entries[:2]]
        self.assertFalse(runs[0] & runs[1])
        self.assertEqual(names_in(entries[2]), runs[0] | runs[1])
        every = {"TestA", "TestAB", "TestB", "TestE", "TestF", "FuzzC", "ExampleD"}
        for name in every:
            hits = [e for e in entries if (e.flag == "-run") == bool(re.match(e.regex, name))]
            self.assertEqual(len(hits), 1, name)
        self.assertNotIn("TestMain", names_in(entries[2]))
        self.assertNotIn("TestMethod", names_in(entries[2]))

    def test_names_that_prefix_each_other_do_not_share_a_piece_run(self) -> None:
        pkg = write_package(self.root, FIXTURE)
        for entry in go_shards.pieces(pkg, 3, self.root)[:2]:
            self.assertTrue(entry.regex.startswith("^(") and entry.regex.endswith(")$"))
            for name in ("TestA", "TestAB"):
                self.assertEqual(bool(re.match(entry.regex, name)), name in names_in(entry))

    def test_the_skip_piece_still_runs_a_test_the_parser_missed(self) -> None:
        pkg = write_package(self.root, FIXTURE)
        entries = go_shards.pieces(pkg, 3, self.root)
        for missed in ("TestOdd", "TestSpaced", "TestGenerated"):
            self.assertNotIn(missed, names_in(entries[0]) | names_in(entries[1]))
            self.assertIsNone(re.match(entries[2].regex, missed), f"{missed} would be skipped")
            for run in entries[:2]:
                self.assertIsNone(re.match(run.regex, missed))

    def test_a_package_with_too_few_tests_stays_whole(self) -> None:
        pkg = write_package(self.root, {"a_test.go": "package fx\n\nfunc TestOnly(t *testing.T) {}\n"})
        self.assertEqual(go_shards.pieces(pkg, 3, self.root), [go_shards.Entry(pkg)])

    def test_the_real_server_package_is_split_with_every_test_once(self) -> None:
        pkg = M + "internal/server"
        entries = go_shards.pieces(pkg, go_shards.SPLIT["internal/server"])
        self.assertEqual(len(entries), go_shards.SPLIT["internal/server"])
        names = go_shards.test_names(pkg)
        self.assertGreater(len(names), 100)
        runs = [names_in(e) for e in entries if e.flag == "-run"]
        self.assertEqual(sum(map(len, runs)), len(set().union(*runs)))
        self.assertEqual(names_in(entries[-1]), set().union(*runs))
        for name in names:
            matching = [e for e in entries if (e.flag == "-run") == bool(re.match(e.regex, name))]
            self.assertEqual(len(matching), 1, name)

    def test_check_rejects_overlapping_pieces(self) -> None:
        e = go_shards.Entry
        bad = [e("p", "-run", "^(A|B)$"), e("p", "-run", "^(B|C)$"), e("p", "-skip", "^(A|B|C)$")]
        self.assertTrue(go_shards.check_pieces(bad))
        self.assertTrue(go_shards.check_pieces([e("p", "-run", "^(A)$"), e("p", "-skip", "^(Z)$")]))
        self.assertFalse(go_shards.check_pieces([e("p", "-run", "^(A)$"), e("p", "-run", "^(B)$"), e("p", "-skip", "^(A|B)$")]))


class CommandLineTest(unittest.TestCase):
    stdin = "\n".join(PACKAGES) + "\n"

    def test_the_shards_printed_one_by_one_add_up_to_every_package(self) -> None:
        printed: list[str] = []
        pieces: list[str] = []
        for i in (1, 2, 3):
            result = run(["--shard", f"{i}/3"], self.stdin)
            self.assertEqual(result.returncode, 0, result.stderr)
            printed += [line for line in result.stdout.splitlines() if "\t" not in line]
            pieces += [line for line in result.stdout.splitlines() if "\t" in line]
        self.assertCountEqual(printed + [M + "internal/server"], PACKAGES)
        self.assertEqual(len(pieces), 3)
        self.assertEqual(sorted(p.split("\t")[1] for p in pieces), ["-run", "-run", "-skip"])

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
