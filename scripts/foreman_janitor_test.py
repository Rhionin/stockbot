#!/usr/bin/env python3
"""Exercise the foreman janitor's decisions against fake items, runs and client."""

import datetime as dt
import io
import os
import re
from contextlib import redirect_stdout
import unittest

import foreman_janitor as j

NOW = dt.datetime(2026, 12, 12, 12, 0, tzinfo=dt.timezone.utc)


def ago(**kw):
    return NOW - dt.timedelta(**kw)


def item(number=7, labels=("foreman:review",), is_pr=True, label_age=None, draft=False, janitor=(), title="Add thing"):
    label_age = label_age or dt.timedelta(hours=2)
    return {
        "number": number,
        "title": title,
        "is_pr": is_pr,
        "draft": draft,
        "labels": list(labels),
        "label_times": {name: NOW - label_age for name in labels},
        "janitor_comment_times": list(janitor),
    }


def run(title, status="completed", age=None):
    age = age or dt.timedelta(hours=10)
    return {"display_title": title, "status": status, "created_at": (NOW - age).strftime("%Y-%m-%dT%H:%M:%SZ")}


class FakeClient:
    def __init__(self):
        self.calls = []

    def dispatch(self, workflow, inputs):
        self.calls.append(("dispatch", workflow, inputs))

    def comment(self, number, body):
        self.calls.append(("comment", number, body))

    def add_labels(self, number, labels):
        self.calls.append(("add_labels", number, labels))

    def remove_label(self, number, label):
        self.calls.append(("remove_label", number, label))


def run_all(items, build_runs=(), review_runs=(), dry_run=False):
    client = FakeClient()
    decisions = j.plan(items, list(build_runs), list(review_runs), NOW)
    with redirect_stdout(io.StringIO()):
        j.apply_decisions(decisions, client, dry_run)
    return decisions, client


def dispatches(client):
    return [c for c in client.calls if c[0] == "dispatch"]


class JanitorTest(unittest.TestCase):
    def test_reviewer_dispatched_when_label_never_started_a_job(self):
        _, client = run_all([item(7, ["foreman:review"])])
        self.assertEqual(dispatches(client), [("dispatch", "claude-review.yml", {"pr": "7"})])
        self.assertIn(("comment", 7, "**[janitor]** Re-dispatched the reviewer: its hand-off didn't start a job."), client.calls)

    def test_fixer_dispatched_for_changes_label(self):
        _, client = run_all([item(8, ["foreman:changes"])])
        self.assertEqual(dispatches(client), [("dispatch", "claude-build.yml", {"number": "8", "mode": "fix"})])
        self.assertIn(("comment", 8, "**[janitor]** Re-dispatched the fixer: its hand-off didn't start a job."), client.calls)

    def test_stalled_builder_dispatched_in_build_mode_for_issue(self):
        _, client = run_all([item(9, ["foreman:building"], is_pr=False)])
        self.assertEqual(dispatches(client), [("dispatch", "claude-build.yml", {"number": "9", "mode": "build"})])
        self.assertIn(("comment", 9, "**[janitor]** Re-dispatched the builder: its hand-off didn't start a job."), client.calls)

    def test_stalled_builder_uses_fix_mode_for_pr(self):
        _, client = run_all([item(10, ["foreman:building"], is_pr=True)])
        self.assertEqual(dispatches(client), [("dispatch", "claude-build.yml", {"number": "10", "mode": "fix"})])

    def test_no_dispatch_within_grace(self):
        for labels, is_pr in ((["foreman:review"], True), (["foreman:changes"], True), (["foreman:building"], False)):
            with self.subTest(labels=labels):
                _, client = run_all([item(7, labels, is_pr=is_pr, label_age=dt.timedelta(minutes=19))])
                self.assertEqual(client.calls, [])

    def test_grace_boundary_dispatches(self):
        _, client = run_all([item(7, ["foreman:review"], label_age=dt.timedelta(minutes=20))])
        self.assertEqual(len(dispatches(client)), 1)

    def test_no_dispatch_when_active_run_exists_new_run_name(self):
        for status in ("queued", "in_progress", "waiting", "requested", "pending"):
            with self.subTest(status=status):
                _, client = run_all([item(7, ["foreman:review"])], review_runs=[run("Claude review #7", status)])
                self.assertEqual(client.calls, [])
        _, client = run_all([item(8, ["foreman:changes"])], build_runs=[run("Builder #8 fix", "in_progress")])
        self.assertEqual(client.calls, [])
        _, client = run_all([item(9, ["foreman:building"], is_pr=False)], build_runs=[run("Builder #9 build", "queued")])
        self.assertEqual(client.calls, [])

    def test_no_dispatch_when_active_run_exists_old_title_format(self):
        _, client = run_all(
            [item(9, ["foreman:building"], is_pr=False, title="Do the big thing")],
            build_runs=[run("Do the big thing", "in_progress")],
        )
        self.assertEqual(client.calls, [])

    def test_run_for_another_number_does_not_block(self):
        _, client = run_all(
            [item(7, ["foreman:review"])],
            review_runs=[run("Claude review #70", "in_progress"), run("Claude review #17", "in_progress")],
        )
        self.assertEqual(len(dispatches(client)), 1)

    def test_no_dispatch_when_run_already_started_after_label(self):
        _, client = run_all(
            [item(7, ["foreman:review"], label_age=dt.timedelta(hours=2))],
            review_runs=[run("Claude review #7", "completed", age=dt.timedelta(hours=1, minutes=50))],
        )
        self.assertEqual(client.calls, [])
        _, client = run_all(
            [item(8, ["foreman:changes"], label_age=dt.timedelta(hours=2))],
            build_runs=[run("Builder #8 fix", "completed", age=dt.timedelta(hours=1))],
        )
        self.assertEqual(client.calls, [])

    def test_run_before_label_does_not_block_reviewer(self):
        _, client = run_all(
            [item(7, ["foreman:review"], label_age=dt.timedelta(hours=2))],
            review_runs=[run("Claude review #7", "completed", age=dt.timedelta(hours=5))],
        )
        self.assertEqual(len(dispatches(client)), 1)

    def test_stalled_builder_waits_when_it_ran_in_last_three_hours(self):
        _, client = run_all(
            [item(9, ["foreman:building"], is_pr=False, label_age=dt.timedelta(hours=8))],
            build_runs=[run("Builder #9 build", "completed", age=dt.timedelta(hours=2, minutes=59))],
        )
        self.assertEqual(client.calls, [])
        _, client = run_all(
            [item(9, ["foreman:building"], is_pr=False, label_age=dt.timedelta(hours=8))],
            build_runs=[run("Builder #9 build", "completed", age=dt.timedelta(hours=3, minutes=1))],
        )
        self.assertEqual(len(dispatches(client)), 1)

    def test_builder_cap_limits_total_active_builders(self):
        active = [run("Builder #101 build", "in_progress"), run("Builder #102 fix", "queued")]
        items = [item(9, ["foreman:building"], is_pr=False), item(10, ["foreman:changes"]), item(11, ["foreman:review"])]
        decisions, client = run_all(items, build_runs=active)
        self.assertEqual(dispatches(client), [
            ("dispatch", "claude-build.yml", {"number": "9", "mode": "build"}),
            ("dispatch", "claude-review.yml", {"pr": "11"}),
        ])
        self.assertEqual([c for c in client.calls if c[0] == "comment" and c[1] == 10], [])
        self.assertIn("builders already active", decisions[1]["reason"])

    def test_reviewers_do_not_count_toward_builder_cap(self):
        active = [run("Builder #101 build", "in_progress")] * 3
        _, client = run_all([item(11, ["foreman:review"])], build_runs=active)
        self.assertEqual(len(dispatches(client)), 1)

    def test_retry_cap_blocks_instead_of_dispatching(self):
        recent = [ago(hours=1), ago(hours=5)]
        _, client = run_all([item(7, ["foreman:review"], janitor=recent)])
        self.assertEqual(dispatches(client), [])
        self.assertEqual(client.calls, [
            ("remove_label", 7, "foreman:review"),
            ("add_labels", 7, ["foreman:blocked"]),
            ("comment", 7, "**[janitor]** Re-dispatched twice in 24 hours without progress; needs a person."),
        ])

    def test_old_janitor_comments_do_not_count(self):
        old = [ago(hours=25), ago(hours=30)]
        _, client = run_all([item(7, ["foreman:review"], janitor=old)])
        self.assertEqual(len(dispatches(client)), 1)

    def test_one_recent_comment_still_dispatches(self):
        _, client = run_all([item(7, ["foreman:review"], janitor=[ago(hours=1)])])
        self.assertEqual(len(dispatches(client)), 1)

    def test_blocked_label_skips(self):
        _, client = run_all([item(7, ["foreman:review", "foreman:blocked"])])
        self.assertEqual(client.calls, [])

    def test_draft_pr_skipped(self):
        _, client = run_all([item(7, ["foreman:review"], draft=True)])
        self.assertEqual(client.calls, [])

    def test_issue_with_review_label_is_ignored(self):
        _, client = run_all([item(7, ["foreman:review"], is_pr=False)])
        self.assertEqual(client.calls, [])

    def test_dry_run_changes_nothing(self):
        _, client = run_all([item(7, ["foreman:review"]), item(8, ["foreman:changes"], janitor=[ago(hours=1), ago(hours=2)])],
                            dry_run=True)
        self.assertEqual(client.calls, [])

    def test_run_matching_formats(self):
        self.assertTrue(j.run_belongs({"display_title": "Builder #5 build"}, 5, "x"))
        self.assertTrue(j.run_belongs({"display_title": "Claude review #5"}, 5, "x"))
        self.assertTrue(j.run_belongs({"name": "Old title"}, 5, "Old title"))
        self.assertFalse(j.run_belongs({"display_title": "Builder #55 build"}, 5, "x"))
        self.assertFalse(j.run_belongs({"display_title": ""}, 5, ""))


class RunNameContractTest(unittest.TestCase):
    """The workflows' run-name lines must render to names the janitor matches."""

    def rendered_run_name(self, workflow):
        path = os.path.join(os.path.dirname(__file__), "..", ".github", "workflows", workflow)
        with open(path, encoding="utf-8") as f:
            line = next(l for l in f if l.startswith("run-name:"))
        value = line[len("run-name:"):].strip()
        # Unquoted, YAML reads " #" as the start of a comment and drops the number.
        self.assertTrue(value.startswith('"') and value.endswith('"'), f"{workflow}: quote run-name")
        return re.sub(r"\$\{\{[^}]*\}\}", "42", value[1:-1])

    def test_builder_and_review_run_names_match_their_item(self):
        for workflow in ("claude-build.yml", "claude-review.yml"):
            name = self.rendered_run_name(workflow)
            self.assertTrue(j.run_belongs({"display_title": name}, 42, "Some issue"), name)
            self.assertFalse(j.run_belongs({"display_title": name}, 4, "Some issue"), name)


if __name__ == "__main__":
    unittest.main()
