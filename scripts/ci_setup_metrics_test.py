#!/usr/bin/env python3
"""Exercise the CI setup metrics collector against a fake GitHub API."""

import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import tempfile
import unittest
from unittest import mock
import urllib.parse

from check_workflow_path_filters import load_workflow
import ci_setup_metrics as m


ROOT = Path(__file__).resolve().parent.parent
MODE_STEPS = {mode: name for name, mode in m.STEP_MODES.items()}
DNS_LINE = "E: Failed to fetch http://archive.ubuntu.com/pool/x.deb Temporary failure resolving 'archive.ubuntu.com'"
SECRET_LINE = "ghp_SECRET0123456789abcdef leaked from a log line"


def iso(base="2026-12-03T00:00:00Z", plus_seconds=0):
    stamp = dt.datetime.fromisoformat(base.replace("Z", "+00:00")) + dt.timedelta(seconds=plus_seconds)
    return stamp.strftime("%Y-%m-%dT%H:%M:%SZ")


def record(attempt, status, seconds, dns, mode="chromium-deps", timed_out=None, transient=False):
    line = (f"ci_browser_setup mode={mode} attempt={attempt} status={status} "
            f"duration_seconds={seconds} dns_failure={'true' if dns else 'false'}")
    if timed_out is None:
        return line
    return line + f" timed_out={'true' if timed_out else 'false'} transient_failure={'true' if transient else 'false'}"


def section(mode, era, lines):
    header = (f"Run bash ../scripts/ci-browser-setup.sh {mode}" if era == "wrapper"
              else next(h for h, v in m.DIRECT_HEADERS.items() if v == mode))
    return [f"##[group]{header}", "shell: /usr/bin/bash", "##[endgroup]", *lines, "##[group]Run actions/cache@v6"]


def stamped(lines):
    return "﻿" + "\n".join(f"2026-12-03T00:00:{i % 60:02d}.0000000Z {line}" for i, line in enumerate(lines))


def run_dict(run_id=1, attempt=1, pr=None, event="pull_request", created="2026-12-03T00:00:00Z"):
    return {"id": run_id, "run_attempt": attempt, "event": event, "head_sha": "a" * 40,
            "html_url": f"https://github.com/o/r/actions/runs/{run_id}", "created_at": created,
            "pull_requests": [{"number": pr}] if pr else []}


def job_dict(job_id, steps, attempt=1, name="Frontend e2e"):
    return {"id": job_id, "name": name, "run_attempt": attempt, "steps": steps,
            "html_url": f"https://github.com/o/r/actions/runs/1/job/{job_id}"}


def step_dict(number, mode, conclusion="success", start="2026-12-03T00:00:00Z", seconds=10):
    return {"number": number, "name": MODE_STEPS[mode], "conclusion": conclusion,
            "started_at": start, "completed_at": iso(start, seconds)}


def invoke(mode="chromium-deps", era="wrapper", records=(), conclusion="success", extra=(),
           start="2026-12-03T00:00:00Z", seconds=10, run_id=1, job_id=11, pr=None, log=True, attempt=1):
    body = [*records, *extra]
    text = stamped(["Set up job", *section(mode, era, body)]) if log else None
    run = run_dict(run_id, attempt, pr)
    job = job_dict(job_id, [step_dict(5, mode, conclusion, start, seconds)], attempt)
    (inv,) = m.parse_job(run, job, text)
    return inv


def kind(**kwargs):
    return m.classify(invoke(**kwargs))


class FakeGitHub:
    def __init__(self):
        self.runs, self.jobs, self.logs, self.calls, self.sha_prs = [], {}, {}, [], {}

    def fetch(self, url, token):
        self.calls.append((url, token))
        parsed = urllib.parse.urlparse(url)
        query = urllib.parse.parse_qs(parsed.query)
        page, per_page = int(query.get("page", ["1"])[0]), int(query.get("per_page", ["30"])[0])
        window = lambda items: items[(page - 1) * per_page: page * per_page]
        if "/actions/workflows/ci.yml/runs" in parsed.path:
            first, last = query["created"][0].split("..")
            runs = [r for r in self.runs if first <= r["created_at"][:10] <= last]
            return self._json({"workflow_runs": window(runs)})
        jobs = re.search(r"/actions/runs/(\d+)/attempts/(\d+)/jobs", parsed.path)
        if jobs:
            return self._json({"jobs": window(self.jobs.get((int(jobs.group(1)), int(jobs.group(2))), []))})
        commit = re.search(r"/commits/(\w+)/pulls", parsed.path)
        if commit:
            return self._json([{"number": n} for n in self.sha_prs.get(commit.group(1), [])])
        logs = re.search(r"/actions/jobs/(\d+)/logs", parsed.path)
        if logs:
            entry = self.logs.get(int(logs.group(1)), 404)
            if isinstance(entry, int):
                return m.Response(entry)
            if isinstance(entry, tuple):
                return m.Response(302, headers={"Location": f"https://logs.example/{logs.group(1)}"})
            return m.Response(200, entry.encode())
        if parsed.netloc == "logs.example":
            return m.Response(200, self.logs[int(parsed.path.strip("/"))][1].encode())
        return m.Response(404)

    @staticmethod
    def _json(payload):
        return m.Response(200, json.dumps(payload).encode())

    def client(self):
        return m.GitHubClient("tok", "o/r", self.fetch)

    def add(self, run_id=1, attempt=1, mode="chromium-deps", era="wrapper", records=(), conclusion="success",
            extra=(), job_id=11, pr=None, log=None, created="2026-12-03T00:00:00Z"):
        run = run_dict(run_id, attempt, pr, created=created)
        if not any(r["id"] == run_id for r in self.runs):
            self.runs.append(run)
        else:
            next(r for r in self.runs if r["id"] == run_id)["run_attempt"] = attempt
        self.jobs.setdefault((run_id, attempt), []).append(
            job_dict(job_id, [step_dict(5, mode, conclusion)], attempt))
        self.logs[job_id] = stamped(section(mode, era, [*records, *extra])) if log is None else log


class ClassifyTests(unittest.TestCase):
    def test_wrapper_outcomes(self):
        dns = [record(1, 100, 5, True)]
        cases = {
            "healthy": (dict(records=[record(1, 0, 4, False)]), m.HEALTHY),
            "recovered": (dict(records=[*dns, record(2, 0, 9, False)], extra=[DNS_LINE]), m.RECOVERED),
            "persistent dns": (dict(records=[*dns, record(2, 100, 5, True)], conclusion="failure", extra=[DNS_LINE]),
                               m.TERMINAL_DNS),
            "dns then other failure": (dict(records=[*dns, record(2, 43, 5, False)], conclusion="failure",
                                            extra=[DNS_LINE]), m.FAILED_OTHER),
            "permanent text beats dns": (dict(records=dns, conclusion="failure",
                                              extra=[DNS_LINE, "E: Unable to locate package x"]), m.FAILED_OTHER),
            "timeout without dns": (dict(records=[record(1, 124, 180, False)], conclusion="failure"),
                                    m.TIMEOUT_NO_DNS),
            "timeout with dns twice": (dict(records=[record(1, 124, 180, True), record(2, 124, 180, True)],
                                            conclusion="failure", extra=[DNS_LINE]), m.TERMINAL_DNS),
            "killed wrapper has no record": (dict(conclusion="failure"), m.NO_FINAL),
            "interrupt status": (dict(records=[record(1, 143, 3, False)], conclusion="failure"), m.CANCELLED),
            "cancelled step": (dict(conclusion="cancelled"), m.CANCELLED),
            "success without record": (dict(), m.UNKNOWN),
            "timeout recovered": (dict(records=[record(1, 124, 180, False, timed_out=True),
                                                record(2, 0, 9, False, timed_out=False)]), m.RECOVERED_TIMEOUT),
            "killed at deadline recovered": (dict(records=[record(1, 137, 190, False, timed_out=True),
                                                           record(2, 0, 9, False, timed_out=False)]),
                                             m.RECOVERED_TIMEOUT),
            "transient recovered": (dict(records=[record(1, 100, 9, False, timed_out=False, transient=True),
                                                  record(2, 0, 9, False, timed_out=False)]), m.RECOVERED_TIMEOUT),
            "dns recovery keeps its kind": (dict(records=[record(1, 124, 180, True, timed_out=True),
                                                          record(2, 0, 9, False, timed_out=False)],
                                                 extra=[DNS_LINE]), m.RECOVERED),
            "killed at deadline three times": (dict(records=[record(a, 137, 190, False, timed_out=True)
                                                             for a in (1, 2, 3)], conclusion="failure"),
                                               m.TIMEOUT_NO_DNS),
            "fast kill is cancellation": (dict(records=[record(1, 137, 3, False, timed_out=False)],
                                               conclusion="failure"), m.CANCELLED),
        }
        for name, (kwargs, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(kind(**kwargs), expected)

    def test_timeout_recoveries_stay_out_of_the_dns_recovery_rate(self):
        rows = [invoke(records=[record(1, 124, 180, False, timed_out=True), record(2, 0, 9, False, timed_out=False)])]
        s = m.summarize(rows)
        self.assertEqual((s["recovered"], s["recovered_timeout"], s["initial_dns_wrapper"]), (0, 1, 0))
        self.assertIn("| Recovered after a timed-out or transient-network attempt | 1 |", m.render_report(rows))

    def test_direct_era_uses_the_same_dns_definition(self):
        self.assertEqual(kind(era="direct"), m.HEALTHY)
        self.assertEqual(kind(era="direct", conclusion="failure", extra=[DNS_LINE]), m.TERMINAL_DNS)
        self.assertEqual(kind(era="direct", conclusion="failure", extra=["Error: ECONNRESET"]), m.FAILED_OTHER)
        self.assertEqual(kind(era="direct", conclusion="failure", extra=[DNS_LINE, "403 Forbidden"]), m.FAILED_OTHER)

    def test_missing_logs_are_unknown_not_success(self):
        inv = invoke(log=False)
        self.assertFalse(inv["logs_available"])
        self.assertEqual(m.classify(inv), m.UNKNOWN)

    def test_elapsed_comes_from_step_times_and_includes_the_retry_wait(self):
        inv = invoke(records=[record(1, 100, 5, True), record(2, 0, 10, False)], seconds=40)
        self.assertEqual(inv["elapsed_seconds"], 40)
        self.assertEqual(sum(r["duration_seconds"] for r in inv["records"]), 15)

    def test_modes_eras_and_cache_paths(self):
        warm = invoke(mode="chromium-deps", records=[record(1, 0, 1, False)])
        cold = invoke(mode="chromium", records=[record(1, 0, 1, False, "chromium")])
        poppler = invoke(mode="poppler", era="direct")
        self.assertEqual((warm["mode"], warm["cache_path"], warm["era"]), ("chromium-deps", "warm (cache hit)", "wrapper"))
        self.assertEqual(cold["cache_path"], "cold (cache miss)")
        self.assertEqual((poppler["era"], poppler["cache_path"]), ("direct", "n/a"))

    def test_skipped_steps_are_not_invocations(self):
        job = job_dict(11, [step_dict(5, "chromium", "skipped"), step_dict(6, "chromium-deps", "skipped")])
        self.assertEqual(m.parse_job(run_dict(), job, stamped(["Set up job"])), [])

    def test_regexes_match_the_wrapper_script(self):
        script = (ROOT / "scripts/ci-browser-setup.sh").read_text()
        patterns = re.findall(r"grep -Eqi '([^']+)'", script)
        self.assertEqual(sorted(patterns),
                         sorted([m.DNS_RE.pattern, m.PERMANENT_RE.pattern, m.TRANSIENT_RE.pattern]))
        printf = re.search(r"printf '(ci_browser_setup [^']*)\\n'", script)
        self.assertIsNotNone(printf, "record line not found in the script")
        values = iter(["chromium-deps", "1", "124", "190", "false", "true", "false"])
        line = re.sub("%s", lambda _: next(values), printf.group(1))
        match = m.RECORD.match(line)
        self.assertIsNotNone(match, line)
        self.assertEqual(match.groups()[5:], ("true", "false"))


class CollectTests(unittest.TestCase):
    def test_rerun_attempts_are_all_collected(self):
        fake = FakeGitHub()
        fake.add(run_id=7, attempt=1, job_id=71, records=[record(1, 100, 5, True), record(2, 100, 5, True)],
                 conclusion="failure", extra=[DNS_LINE])
        fake.add(run_id=7, attempt=2, job_id=72, records=[record(1, 0, 5, False)])
        rows = m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3))
        self.assertEqual(len({r["key"] for r in rows}), 2)
        self.assertEqual(sorted(m.classify(r) for r in rows), [m.HEALTHY, m.TERMINAL_DNS])
        self.assertEqual({r["run_attempt"] for r in rows}, {1, 2})

    def test_paginates_runs_and_jobs_and_windows_the_dates(self):
        fake = FakeGitHub()
        fake.runs = [run_dict(1000 + i) for i in range(230)]
        fake.add(run_id=1229, job_id=5100, records=[record(1, 0, 5, False)])
        filler = [job_dict(5000 + i, [{"number": 1, "name": "Checkout code", "conclusion": "success"}]) for i in range(100)]
        fake.jobs[(1229, 1)] = filler + fake.jobs[(1229, 1)]
        rows = m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3))
        self.assertEqual([r["job_id"] for r in rows], [5100])
        run_pages = [u for u, _ in fake.calls if "/workflows/ci.yml/runs" in u]
        self.assertEqual(len(run_pages), 3)
        self.assertEqual(len([u for u, _ in fake.calls if "/runs/1229/attempts/1/jobs" in u]), 2)
        fake.calls.clear()
        m.collect(fake.client(), dt.date(2026, 11, 24), dt.date(2026, 12, 3))
        windows = {urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["created"][0]
                   for u, _ in fake.calls if "/workflows/ci.yml/runs" in u}
        self.assertEqual(windows, {"2026-11-24..2026-11-30", "2026-12-01..2026-12-03"})

    def test_unavailable_logs_count_against_coverage_and_never_as_success(self):
        for status in (404, 410, 500):
            with self.subTest(status=status):
                fake = FakeGitHub()
                fake.add(job_id=11, records=[record(1, 0, 5, False)])
                fake.logs[11] = status
                (row,) = m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3))
                summary = m.summarize([row])
                self.assertEqual((summary["observed"], summary["total"], summary["counts"][m.UNKNOWN]), (0, 1, 1))
                self.assertEqual(summary["coverage"], "0/1 (0.0%)")
                self.assertEqual(summary["terminal_dns"], 0)

    def test_pull_requests_are_resolved_through_the_commit_only_for_dns_failures(self):
        fake = FakeGitHub()
        sha = "a" * 40
        fake.sha_prs[sha] = [603, 700]
        fake.add(run_id=1, job_id=11, mode="poppler", era="direct", conclusion="failure", extra=[DNS_LINE])
        fake.add(run_id=2, job_id=21, mode="poppler", era="direct", conclusion="failure", extra=[DNS_LINE])
        fake.add(run_id=3, job_id=31, records=[record(1, 0, 5, False)])
        fake.add(run_id=4, job_id=41, mode="poppler", era="direct", conclusion="failure", extra=[DNS_LINE], pr=9)
        rows = {r["run_id"]: r for r in m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3))}
        self.assertEqual([rows[i]["pr"] for i in (1, 2, 3, 4)], [603, 603, None, 9])
        lookups = [u for u, _ in fake.calls if "/commits/" in u]
        self.assertEqual(len(lookups), 1)  # one lookup per commit, none for healthy or already linked runs

    def test_token_is_not_sent_to_the_log_host(self):
        fake = FakeGitHub()
        fake.add(job_id=11, records=[record(1, 0, 5, False)])
        fake.logs[11] = ("redirect", stamped(section("chromium-deps", "wrapper", [record(1, 0, 5, False)])))
        (row,) = m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3))
        self.assertEqual(m.classify(row), m.HEALTHY)
        api = [t for u, t in fake.calls if u.startswith("https://api.github.com")]
        self.assertTrue(api and all(t == "tok" for t in api))
        self.assertEqual([t for u, t in fake.calls if u.startswith("https://logs.example")], [None])

    def test_jobs_without_setup_steps_are_not_fetched(self):
        fake = FakeGitHub()
        fake.runs = [run_dict(1)]
        fake.jobs[(1, 1)] = [job_dict(11, [{"number": 1, "name": "Run Go tests", "conclusion": "success"}])]
        self.assertEqual(m.collect(fake.client(), dt.date(2026, 12, 3), dt.date(2026, 12, 3)), [])
        self.assertFalse([u for u, _ in fake.calls if "/logs" in u])


class MergeTests(unittest.TestCase):
    def test_overlapping_collection_does_not_duplicate(self):
        row = invoke(records=[record(1, 0, 5, False)])
        merged = m.merge(m.merge([], [row]), [dict(row)])
        self.assertEqual(len(merged), 1)

    def test_rows_are_upserted_and_never_deleted(self):
        old = invoke(records=[record(1, 0, 5, False)], job_id=11)
        other = invoke(records=[record(1, 0, 5, False)], job_id=12)
        merged = m.merge([old, other], [dict(old, elapsed_seconds=99)])
        self.assertEqual({r["key"] for r in merged}, {old["key"], other["key"]})
        self.assertEqual(next(r for r in merged if r["key"] == old["key"])["elapsed_seconds"], 99)

    def test_expired_log_never_replaces_a_readable_row_but_a_readable_row_replaces_it(self):
        good = invoke(records=[record(1, 100, 5, True)], conclusion="failure", extra=[DNS_LINE])
        lost = invoke(records=[record(1, 100, 5, True)], conclusion="failure", log=False)
        self.assertEqual(good["key"], lost["key"])
        self.assertTrue(m.merge([good], [lost])[0]["logs_available"])
        self.assertTrue(m.merge([lost], [good])[0]["logs_available"])


class ReportTests(unittest.TestCase):
    def successes(self, count, **kwargs):
        return [invoke(records=[record(1, 0, 5, False)], seconds=i + 1, job_id=100 + i, run_id=100 + i, **kwargs)
                for i in range(count)]

    def test_p95_needs_enough_samples(self):
        few = m.summarize(self.successes(m.MIN_P95_SAMPLES - 1))
        self.assertIsNone(few["elapsed_p95"])
        self.assertIn(f"insufficient samples (n={m.MIN_P95_SAMPLES - 1}", m.render_report(self.successes(m.MIN_P95_SAMPLES - 1)))
        enough = m.summarize(self.successes(20))
        self.assertEqual((enough["elapsed_median"], enough["elapsed_p95"], enough["elapsed_n"]), (10.5, 19, 20))

    def test_rates_show_counts_and_empty_denominators(self):
        rows = [*self.successes(3), invoke(records=[record(1, 100, 5, True), record(2, 100, 5, True)],
                                           conclusion="failure", extra=[DNS_LINE], job_id=900, run_id=900)]
        summary = m.summarize(rows)
        self.assertEqual((summary["terminal_dns"], summary["observed"]), (1, 4))
        self.assertIn("1/4 (25.0%)", m.render_report(rows))
        self.assertEqual(m._rate(0, 0), "n/a (no observations)")

    def test_unclassified_rows_stay_out_of_the_denominator(self):
        rows = [*self.successes(2), invoke(conclusion="failure", job_id=800, run_id=800),
                invoke(conclusion="cancelled", job_id=801, run_id=801), invoke(log=False, job_id=802, run_id=802)]
        summary = m.summarize(rows)
        self.assertEqual((summary["observed"], summary["total"]), (2, 5))
        self.assertEqual(summary["coverage"], "2/5 (40.0%)")

    def test_outage_cluster_is_one_episode_across_runs_and_prs(self):
        starts = [0, 10, 20, 25, 40, 50]
        prs = [601, 602, 603, 605, 606, 606]
        rows = [invoke(era="direct", conclusion="failure", extra=[DNS_LINE], run_id=2000 + i, job_id=2000 + i,
                       pr=prs[i], start=iso("2026-11-02T10:00:00Z", minutes * 60))
                for i, minutes in enumerate(starts)]
        rows.append(invoke(era="direct", conclusion="failure", extra=[DNS_LINE], run_id=3000, job_id=3000,
                           pr=610, start="2026-11-02T20:00:00Z"))
        groups = m.episodes(rows)
        self.assertEqual([len(g) for g in groups], [6, 1])
        self.assertEqual(len({r["run_id"] for r in groups[0]}), 6)
        self.assertEqual(len({r["pr"] for r in groups[0]}), 5)
        self.assertIn("| 2026-11-02T10:00:00Z | 2026-11-02T10:50:00Z | 6 | 6 | 5 | 0 | 6 |", m.render_report(rows))

    def test_episode_gap_is_measured_between_consecutive_failures(self):
        rows = [invoke(era="direct", conclusion="failure", extra=[DNS_LINE], run_id=i, job_id=i,
                       start=iso("2026-11-02T10:00:00Z", i * 50 * 60)) for i in range(3)]
        self.assertEqual([len(g) for g in m.episodes(rows)], [3])

    def test_permanent_errors_are_not_outage_episodes(self):
        rows = [invoke(records=[record(1, 100, 5, True)], conclusion="failure",
                       extra=[DNS_LINE, "E: Unable to locate package x"])]
        self.assertEqual(m.episodes(rows), [])

    def test_report_separates_eras_and_links_non_healthy_sources(self):
        rows = [*self.successes(2, era="direct"),
                invoke(era="direct", conclusion="failure", extra=[DNS_LINE], run_id=55, job_id=55),
                invoke(records=[record(1, 100, 5, True), record(2, 0, 5, False)], extra=[DNS_LINE], run_id=56, job_id=56),
                invoke(records=[record(1, 124, 180, False)], conclusion="failure", run_id=57, job_id=57)]
        report = m.render_report(rows)
        self.assertIn("### Before: direct install (baseline), n=3", report)
        self.assertIn("### After: bounded retry wrapper, n=2", report)
        self.assertIn("Events: pull_request=3.", report)
        self.assertIn("[job](https://github.com/o/r/actions/runs/1/job/56)", report)
        self.assertIn("| recovered |", report)
        self.assertIn("| timeout_no_dns |", report)
        self.assertEqual(m.summarize(rows[3:4])["recovered"], 1)
        self.assertIn("1/1 (100.0%)", report)

    def test_empty_dataset_and_missing_era(self):
        self.assertIn("No setup invocations collected yet", m.render_report([]))
        self.assertIn("No invocations observed.", m.render_report(self.successes(1, era="direct")))

    def test_dataset_and_report_never_contain_raw_log_text(self):
        inv = invoke(records=[record(1, 0, 5, False)], extra=[SECRET_LINE])
        self.assertNotIn("SECRET0123456789", json.dumps(inv))
        self.assertNotIn("SECRET0123456789", m.render_report([inv]))


class CliTests(unittest.TestCase):
    def run_main(self, fake, directory, extra=()):
        client = fake.client()
        summary = Path(directory) / "summary.md"
        env = {"GH_TOKEN": "tok", "GITHUB_STEP_SUMMARY": str(summary)}
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(m, "GitHubClient", lambda token, repo: client):
            code = m.main(["--data-dir", str(Path(directory) / "data"), "--since", "2026-12-03",
                           "--until", "2026-12-03", "--summary", *extra])
        return code, summary

    def test_writes_dataset_report_and_summary_and_is_idempotent(self):
        fake = FakeGitHub()
        fake.add(records=[record(1, 0, 5, False)])
        with tempfile.TemporaryDirectory() as directory:
            code, summary = self.run_main(fake, directory)
            self.assertEqual(code, 0)
            data = Path(directory) / "data"
            first = {name: (data / name).read_bytes() for name in ("invocations.jsonl", "report.md", "README.md")}
            self.assertIn("# CI setup metrics", summary.read_text())
            self.run_main(fake, directory)
            self.assertEqual(first, {name: (data / name).read_bytes() for name in first})

    def test_token_is_required(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(m.main(["--data-dir", "unused"]), 2)


class ResumeAndLimitTests(unittest.TestCase):
    def run_main(self, client, directory):
        env = {"GH_TOKEN": "tok"}
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(m, "GitHubClient", lambda token, repo: client):
            return m.main(["--data-dir", str(Path(directory) / "data"), "--since", "2026-12-03", "--until", "2026-12-03"])

    def test_collected_attempts_are_not_fetched_again_but_unreadable_ones_are_retried(self):
        fake = FakeGitHub()
        fake.add(run_id=1, job_id=11, records=[record(1, 0, 5, False)])
        fake.add(run_id=2, job_id=21, records=[record(1, 0, 5, False)])
        fake.logs[21] = 410
        with tempfile.TemporaryDirectory() as directory:
            self.run_main(fake.client(), directory)
            fake.calls.clear()
            fake.logs[21] = stamped(section("chromium-deps", "wrapper", [record(1, 0, 5, False)]))
            self.run_main(fake.client(), directory)
            fetched = [u for u, _ in fake.calls]
            self.assertFalse([u for u in fetched if "/runs/1/attempts/1/jobs" in u or "/jobs/11/logs" in u])
            self.assertTrue([u for u in fetched if "/jobs/21/logs" in u])
            rows = m.load(Path(directory) / "data/invocations.jsonl")
            self.assertTrue(all(row["logs_available"] for row in rows))
            self.assertEqual(len(rows), 2)

    def test_a_failure_midway_keeps_collected_rows_and_a_matching_report(self):
        fake = FakeGitHub()
        fake.add(run_id=1, job_id=11, records=[record(1, 0, 5, False)])
        fake.add(run_id=2, job_id=21, records=[record(1, 0, 5, False)])

        def flaky(url, token):
            if "/runs/2/attempts/1/jobs" in url:
                raise RuntimeError("network down")
            return fake.fetch(url, token)

        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(RuntimeError):
                self.run_main(m.GitHubClient("tok", "o/r", flaky), directory)
            data = Path(directory) / "data"
            self.assertEqual(len(m.load(data / "invocations.jsonl")), 1)
            self.assertIn("1 setup-step invocations", (data / "report.md").read_text())

    def test_rate_limit_delays(self):
        self.assertEqual(m.rate_limit_delay(429, {"Retry-After": "30"}, 1000.0), 31)
        self.assertEqual(m.rate_limit_delay(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1100"}, 1000.0), 101)
        self.assertEqual(m.rate_limit_delay(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "900"}, 1000.0), 1)
        self.assertIsNone(m.rate_limit_delay(403, {"X-RateLimit-Remaining": "40"}, 1000.0))
        self.assertIsNone(m.rate_limit_delay(500, {"Retry-After": "30"}, 1000.0))
        self.assertIsNone(m.rate_limit_delay(404, {}, 1000.0))


class WorkflowContractTests(unittest.TestCase):
    def setUp(self):
        self.workflow = load_workflow(ROOT / ".github/workflows/ci-setup-metrics.yml")
        self.job = self.workflow["jobs"]["collect"]

    def test_runs_only_on_schedule_and_manual_dispatch(self):
        self.assertEqual(set(self.workflow["on"]), {"schedule", "workflow_dispatch"})
        self.assertEqual(len(self.workflow["on"]["schedule"]), 1)

    def test_token_scopes_are_read_for_actions_and_write_only_for_the_data_branch(self):
        self.assertEqual(self.workflow["permissions"], {"contents": "read"})
        self.assertEqual(self.job["permissions"], {"actions": "read", "contents": "write"})

    def test_runs_never_overlap_and_are_not_cancelled_midway(self):
        # load_workflow keeps YAML booleans as strings, so a truthiness check would pass vacuously.
        self.assertEqual(self.workflow["concurrency"]["cancel-in-progress"], "false")
        self.assertEqual(self.workflow["concurrency"]["group"], "ci-setup-metrics")

    def test_no_untrusted_code_or_extra_secrets(self):
        text = (ROOT / ".github/workflows/ci-setup-metrics.yml").read_text()
        self.assertNotIn("pull_request", text)
        self.assertNotIn("head_ref", text)
        self.assertEqual(set(re.findall(r"secrets\.(\w+)", text)), set())
        for step in self.job["steps"]:
            if "actions/checkout" in step.get("uses", ""):
                self.assertNotIn("ref", step.get("with", {}))
                self.assertEqual(step["with"]["persist-credentials"], "false")
        for step in self.job["steps"]:
            self.assertNotIn("${{ inputs.", step.get("run", ""))

    def test_partial_progress_is_published_even_when_collection_fails(self):
        steps = {step["name"]: step for step in self.job["steps"]}
        collect = steps["Collect setup invocations and write the report"]
        commit = steps["Commit the dataset and report to the ci-setup-metrics branch"]
        self.assertIn("timeout-minutes", collect)
        self.assertLess(int(collect["timeout-minutes"]), int(self.job["timeout-minutes"]))
        self.assertIn("always()", commit["if"])
        self.assertIn("steps.data-branch.outcome == 'success'", commit["if"])
        self.assertEqual(steps["Check out the data branch, or start it on first run"]["id"], "data-branch")
        self.assertEqual(set(self.workflow["on"]["workflow_dispatch"]["inputs"]), {"since", "until"})

    def test_collector_runs_with_the_summary_flag_and_commits_only_changes(self):
        runs = "\n".join(step.get("run", "") for step in self.job["steps"])
        self.assertIn("python3 scripts/ci_setup_metrics.py", runs)
        self.assertIn("--summary", runs)
        self.assertIn("git status --porcelain", runs)
        self.assertIn("ci-setup-metrics", runs)

    def test_ci_runs_this_test_in_the_shell_job(self):
        steps = load_workflow(ROOT / ".github/workflows/ci.yml")["jobs"]["shell"]["steps"]
        self.assertTrue(any("scripts/ci_setup_metrics_test.py" in step.get("run", "") for step in steps))


if __name__ == "__main__":
    unittest.main()
