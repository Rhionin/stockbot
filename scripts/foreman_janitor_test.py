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


def item(number=7, labels=("foreman:review",), is_pr=True, label_age=None, draft=False, janitor=(), title="Add thing",
         reviewer_comments=()):
    label_age = label_age or dt.timedelta(hours=2)
    return {
        "number": number,
        "title": title,
        "is_pr": is_pr,
        "draft": draft,
        "labels": list(labels),
        "label_times": {name: NOW - label_age for name in labels},
        "janitor_comment_times": list(janitor),
        "reviewer_comments": list(reviewer_comments),
    }


def run(title, status="completed", age=None, finished_ago=None):
    age = age or dt.timedelta(hours=10)
    stamp = "%Y-%m-%dT%H:%M:%SZ"
    out = {"display_title": title, "status": status, "created_at": (NOW - age).strftime(stamp)}
    if finished_ago is not None:
        out["updated_at"] = (NOW - finished_ago).strftime(stamp)
    return out


def reviewer_comment(body, age):
    return (NOW - age, body)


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


class ConflictedReviewTest(unittest.TestCase):
    def conflicted(self, mergeable, labels=("foreman:review",)):
        it = item(7, labels)
        it["mergeable"] = mergeable
        return it

    def test_conflicted_pr_goes_to_the_fixer_not_the_reviewer(self):
        _, client = run_all([self.conflicted(False)])
        self.assertEqual(dispatches(client), [("dispatch", "claude-build.yml", {"number": "7", "mode": "fix"})])
        self.assertIn(("remove_label", 7, "foreman:review"), client.calls)
        self.assertIn(("add_labels", 7, ["foreman:changes"]), client.calls)
        self.assertIn(("comment", 7, j.CONFLICT_COMMENT), client.calls)

    def test_conflicted_pr_is_not_counted_toward_give_up(self):
        it = self.conflicted(False)
        it["janitor_comment_times"] = [ago(hours=1), ago(hours=2)]
        decisions, client = run_all([it])
        self.assertEqual(decisions[0]["action"], "label")
        self.assertEqual(len(dispatches(client)), 1)

    def test_unknown_mergeability_does_nothing(self):
        it = self.conflicted(None)
        it["janitor_comment_times"] = [ago(hours=1), ago(hours=2)]
        decisions, client = run_all([it])
        self.assertEqual(decisions[0]["action"], "skip")
        self.assertEqual(client.calls, [])

    def test_mergeable_pr_is_redispatched_to_the_reviewer(self):
        _, client = run_all([self.conflicted(True)])
        self.assertEqual(dispatches(client), [("dispatch", "claude-review.yml", {"pr": "7"})])

    def test_blocked_conflicted_pr_is_skipped(self):
        _, client = run_all([self.conflicted(False, ("foreman:review", "foreman:blocked"))])
        self.assertEqual(client.calls, [])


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
            [item(7, ["foreman:review"], label_age=dt.timedelta(hours=2),
                  reviewer_comments=[reviewer_comment("**[reviewer]** Changes requested.", dt.timedelta(hours=1, minutes=45))])],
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

    def stalled_review(self, comments, finished_ago=dt.timedelta(minutes=10), status="completed", janitor=()):
        started = dt.timedelta(minutes=40)
        return run_all(
            [item(7, ["foreman:review"], label_age=dt.timedelta(hours=2), janitor=janitor, reviewer_comments=comments)],
            review_runs=[run("Claude review #7", status, age=started, finished_ago=finished_ago)],
        )

    def test_review_without_verdict_is_redispatched(self):
        reviewing = reviewer_comment("**[reviewer]** Reviewing.", dt.timedelta(minutes=39))
        _, client = self.stalled_review([reviewing])
        self.assertEqual(dispatches(client), [("dispatch", "claude-review.yml", {"pr": "7"})])
        self.assertIn(("comment", 7, "**[janitor]** Re-dispatched the reviewer: its last run ended without a verdict."),
                      client.calls)

    def test_review_without_any_comment_is_redispatched(self):
        _, client = self.stalled_review([])
        self.assertEqual(len(dispatches(client)), 1)

    def test_review_that_finished_moments_ago_is_left_alone(self):
        reviewing = reviewer_comment("**[reviewer]** Reviewing.", dt.timedelta(minutes=39))
        _, client = self.stalled_review([reviewing], finished_ago=dt.timedelta(seconds=30))
        self.assertEqual(client.calls, [])

    def test_review_that_stopped_blocks_without_dispatch(self):
        comments = [
            reviewer_comment("**[reviewer]** Reviewing.", dt.timedelta(minutes=39)),
            reviewer_comment("**[reviewer]** Stopped: CI failing.", dt.timedelta(minutes=30)),
        ]
        _, client = self.stalled_review(comments)
        self.assertEqual(client.calls, [
            ("remove_label", 7, "foreman:review"),
            ("add_labels", 7, ["foreman:blocked"]),
            ("comment", 7, "**[janitor]** The reviewer stopped (see its comment above); needs a person."),
        ])

    def test_stopped_comment_from_an_earlier_run_is_ignored(self):
        old_stop = reviewer_comment("**[reviewer]** Stopped: CI failing.", dt.timedelta(hours=1, minutes=30))
        reviewing = reviewer_comment("**[reviewer]** Reviewing.", dt.timedelta(minutes=39))
        _, client = self.stalled_review([old_stop, reviewing])
        self.assertEqual(len(dispatches(client)), 1)
        self.assertNotIn(("add_labels", 7, ["foreman:blocked"]), client.calls)

    def test_review_with_merged_or_changes_comment_is_skipped(self):
        for body in ("**[reviewer]** Merged.", "**[reviewer]** Changes requested."):
            with self.subTest(body=body):
                comments = [
                    reviewer_comment("**[reviewer]** Reviewing.", dt.timedelta(minutes=39)),
                    reviewer_comment(body, dt.timedelta(minutes=15)),
                ]
                _, client = self.stalled_review(comments)
                self.assertEqual(client.calls, [])

    def test_active_review_run_is_skipped(self):
        _, client = self.stalled_review([], status="in_progress")
        self.assertEqual(client.calls, [])

    def test_review_retry_cap_blocks_instead_of_redispatching(self):
        _, client = self.stalled_review([], janitor=[ago(hours=1), ago(hours=5)])
        self.assertEqual(client.calls, [
            ("remove_label", 7, "foreman:review"),
            ("add_labels", 7, ["foreman:blocked"]),
            ("comment", 7, "**[janitor]** Re-dispatched twice in 24 hours without progress; needs a person."),
        ])

    def test_run_matching_formats(self):
        self.assertTrue(j.run_belongs({"display_title": "Builder #5 build"}, 5, "x"))
        self.assertTrue(j.run_belongs({"display_title": "Claude review #5"}, 5, "x"))
        self.assertTrue(j.run_belongs({"name": "Old title"}, 5, "Old title"))
        self.assertFalse(j.run_belongs({"display_title": "Builder #55 build"}, 5, "x"))
        self.assertFalse(j.run_belongs({"display_title": ""}, 5, ""))


def orphan(number=960, issue=957, ci="success", author="claude[bot]", labels=(), draft=False, janitor=()):
    return {
        "number": number, "title": "Backstop", "is_pr": True, "orphan": True, "issue_number": issue,
        "author": author, "draft": draft, "labels": list(labels), "ci": ci,
        "janitor_comment_times": list(janitor),
    }


class OrphanBuilderPrTest(unittest.TestCase):
    def labels_added(self, client):
        return [c for c in client.calls if c[0] == "add_labels"]

    def test_green_ci_is_handed_to_review(self):
        _, client = run_all([orphan(ci="success")])
        self.assertEqual(self.labels_added(client), [("add_labels", 960, ["foreman:review"])])
        self.assertIn(("comment", 960, j.ORPHAN_REVIEW_COMMENT), client.calls)
        self.assertEqual(dispatches(client), [("dispatch", j.REVIEW_WORKFLOW, {"pr": "960"})])

    def test_red_ci_goes_to_the_fixer(self):
        _, client = run_all([orphan(ci="failure")])
        self.assertEqual(self.labels_added(client), [("add_labels", 960, ["foreman:changes"])])
        self.assertEqual(dispatches(client), [("dispatch", j.BUILD_WORKFLOW, {"number": "960", "mode": "fix"})])

    def test_red_orphan_waits_when_three_builders_are_active(self):
        busy = [run(f"Builder #{n}", status="in_progress", age=dt.timedelta(minutes=5)) for n in (1, 2, 3)]
        _, client = run_all([orphan(ci="failure")], build_runs=busy)
        self.assertEqual(client.calls, [])

    def test_pending_ci_is_left_alone(self):
        _, client = run_all([orphan(ci="pending")])
        self.assertEqual(client.calls, [])

    def test_prs_from_people_and_bots_are_ignored(self):
        for author in ("someone", "dependabot[bot]"):
            _, client = run_all([orphan(author=author)])
            self.assertEqual(client.calls, [], author)

    def test_blocked_pr_is_ignored(self):
        _, client = run_all([orphan(labels=["foreman:blocked"])])
        self.assertEqual(client.calls, [])

    def test_draft_is_ignored(self):
        _, client = run_all([orphan(draft=True)])
        self.assertEqual(client.calls, [])

    def test_recent_builder_run_for_the_issue_or_pr_waits(self):
        for title in ("Builder #957", "Builder #960"):
            for build in (run(title, age=dt.timedelta(minutes=50), finished_ago=dt.timedelta(minutes=10)),
                          run(title, status="in_progress", age=dt.timedelta(hours=1))):
                _, client = run_all([orphan()], build_runs=[build])
                self.assertEqual(client.calls, [], title)

    def test_old_or_unrelated_builder_run_does_not_block(self):
        old = run("Builder #957", age=dt.timedelta(hours=3), finished_ago=dt.timedelta(minutes=45))
        other = run("Builder #111", age=dt.timedelta(minutes=5))
        _, client = run_all([orphan()], build_runs=[old, other])
        self.assertEqual(self.labels_added(client), [("add_labels", 960, ["foreman:review"])])

    def test_two_earlier_handoffs_block_instead(self):
        _, client = run_all([orphan(janitor=[ago(hours=3), ago(hours=1)])])
        self.assertEqual(self.labels_added(client), [("add_labels", 960, ["foreman:blocked"])])
        self.assertNotIn("foreman:review", str(client.calls))

    def test_dry_run_changes_nothing(self):
        _, client = run_all([orphan()], dry_run=True)
        self.assertEqual(client.calls, [])

    def test_ci_state(self):
        done = {"status": "completed", "conclusion": "success"}
        self.assertEqual(j.ci_state([]), "pending")
        self.assertEqual(j.ci_state([done, {"status": "in_progress"}]), "pending")
        self.assertEqual(j.ci_state([done, {"status": "completed", "conclusion": "skipped"}]), "success")
        self.assertEqual(j.ci_state([done, {"status": "completed", "conclusion": "failure"}]), "failure")

    def test_builder_issue_from_branch(self):
        self.assertEqual(j.builder_issue("claude/957-janitor"), 957)
        self.assertIsNone(j.builder_issue("feature/957-x"))


def check(name, status="completed", conclusion="success"):
    return {"name": name, "status": status, "conclusion": conclusion}


class HandoffClient(FakeClient):
    """A client whose PR and check runs the end-of-run step reads."""

    def __init__(self, pr, checks, later_checks=(), comments=()):
        super().__init__()
        self.pr = pr
        self.checks = [list(checks), *[list(c) for c in later_checks]]
        self.posted = list(comments)

    def pull(self, number):
        return self.pr if number == self.pr["number"] else None

    def open_pulls(self):
        return [self.pr]

    def check_runs(self, sha):
        return self.checks.pop(0) if len(self.checks) > 1 else self.checks[0]

    def comments(self, number, since):
        return self.posted


def builder_pr(number=960, branch="claude/957-thing", labels=(), draft=False, author="claude[bot]", state="open"):
    return {"number": number, "state": state, "draft": draft, "head": {"ref": branch, "sha": "abc"},
            "user": {"login": author}, "labels": [{"name": n} for n in labels]}


class BuilderHandoffTest(unittest.TestCase):
    """The builder workflow's end-of-run step for a PR the run left unlabelled."""

    IGNORE = ["Builder", "Builder hand-off"]

    def run_step(self, client, number=957, mode="build", ignore=None):
        sleeps = []
        with redirect_stdout(io.StringIO()):
            j.handoff(client, number, mode, self.IGNORE if ignore is None else ignore, False, NOW,
                      sleep=sleeps.append, wait=dt.timedelta(minutes=2), poll=dt.timedelta(seconds=30))
        return sleeps

    def labels(self, client):
        return [c for c in client.calls if c[0] == "add_labels"]

    def test_green_pr_without_a_label_goes_to_review_with_a_builder_comment(self):
        client = HandoffClient(builder_pr(), [check("Go tests"), check("Builder", "in_progress", None)])
        self.run_step(client)
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:review"])])
        self.assertEqual(dispatches(client), [("dispatch", j.REVIEW_WORKFLOW, {"pr": "960"})])
        comment = next(c for c in client.calls if c[0] == "comment")
        self.assertTrue(comment[2].startswith("**[builder]** Ready for review."))

    def test_red_pr_goes_to_the_fixer(self):
        client = HandoffClient(builder_pr(), [check("Go tests", conclusion="failure"), check("Builder", conclusion="failure")])
        self.run_step(client)
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:changes"])])
        self.assertEqual(dispatches(client), [("dispatch", j.BUILD_WORKFLOW, {"number": "960", "mode": "fix"})])
        comment = next(c for c in client.calls if c[0] == "comment")
        self.assertTrue(comment[2].startswith("**[builder]** Stopped:"))

    def test_the_builders_own_checks_do_not_count_toward_ci(self):
        # Red only because the agent job failed: without the ignore list the PR would go to the fixer.
        client = HandoffClient(builder_pr(), [check("Go tests"), check("Builder", conclusion="failure")])
        self.run_step(client)
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:review"])])
        client = HandoffClient(builder_pr(), [check("Go tests"), check("Builder", conclusion="failure")])
        self.run_step(client, ignore=[])
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:changes"])])

    def test_a_pr_the_builder_already_labelled_is_left_alone(self):
        for label in ("foreman:review", "foreman:changes", "foreman:building", "foreman:blocked"):
            client = HandoffClient(builder_pr(labels=[label]), [check("Go tests")])
            self.run_step(client)
            self.assertEqual(client.calls, [], label)

    def test_waits_for_pending_ci_then_hands_off(self):
        client = HandoffClient(builder_pr(), [check("Go tests", "in_progress", None)], later_checks=[[check("Go tests")]])
        sleeps = self.run_step(client)
        self.assertEqual(sleeps, [30.0])
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:review"])])

    def test_ci_that_never_settles_changes_nothing(self):
        client = HandoffClient(builder_pr(), [check("Go tests", "in_progress", None)])
        sleeps = self.run_step(client)
        self.assertEqual(len(sleeps), 4)
        self.assertEqual(client.calls, [])

    def test_fix_mode_uses_the_pr_itself_and_build_mode_finds_it_by_branch(self):
        client = HandoffClient(builder_pr(number=960), [check("Go tests")])
        self.run_step(client, number=960, mode="fix")
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:review"])])
        client = HandoffClient(builder_pr(number=960, branch="claude/111-other"), [check("Go tests")])
        self.run_step(client, number=957, mode="build")
        self.assertEqual(client.calls, [])

    def test_closed_draft_and_person_prs_are_left_alone(self):
        for pr in (builder_pr(state="closed"), builder_pr(draft=True), builder_pr(author="someone")):
            client = HandoffClient(pr, [check("Go tests")])
            self.run_step(client, number=960, mode="fix")
            self.assertEqual(client.calls, [])

    def test_two_earlier_workflow_handoffs_block_instead_of_labelling_again(self):
        earlier = [{"user": {"login": j.BOT_LOGIN}, "body": j.BUILDER_RED_COMMENT,
                    "created_at": (NOW - dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:%SZ")} for h in (3, 1)]
        client = HandoffClient(builder_pr(), [check("Go tests", conclusion="failure")], comments=earlier)
        self.run_step(client)
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:blocked"])])
        self.assertEqual(dispatches(client), [])

    def test_main_runs_the_step_from_the_workflow_environment(self):
        client = HandoffClient(builder_pr(), [check("Go tests")])
        env = {"HANDOFF_NUMBER": "957", "HANDOFF_MODE": "build", "HANDOFF_IGNORE": "Builder, Builder hand-off"}
        with redirect_stdout(io.StringIO()):
            self.assertEqual(j.main(env=env, client=client, now=NOW), 0)
        self.assertEqual(self.labels(client), [("add_labels", 960, ["foreman:review"])])

    def test_dry_run_changes_nothing(self):
        client = HandoffClient(builder_pr(), [check("Go tests")])
        env = {"HANDOFF_NUMBER": "957", "DRY_RUN": "true"}
        with redirect_stdout(io.StringIO()):
            j.main(env=env, client=client, now=NOW)
        self.assertEqual(client.calls, [])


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



class AgentWorkflowContractTest(unittest.TestCase):
    """The agent workflows must let the janitor's dispatches through and let agents wait for CI."""

    def test_every_dispatched_workflow_allows_the_janitor(self):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows")
        for workflow in (j.BUILD_WORKFLOW, j.REVIEW_WORKFLOW):
            with open(os.path.join(root, workflow), encoding="utf-8") as f:
                lists = re.findall(r'^\s*allowed_bots:\s*"([^"]*)"', f.read(), re.M)
            self.assertTrue(lists, f"{workflow} has no allowed_bots")
            for allowed in lists:
                bots = [b.strip().lower().removesuffix("[bot]") for b in allowed.split(",")]
                self.assertIn("github-actions", bots, f"{workflow} would refuse the janitor's dispatch")

    def workflow(self, name):
        import yaml

        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows")
        with open(os.path.join(root, name), encoding="utf-8") as f:
            return yaml.safe_load(f)

    def test_janitor_can_read_check_runs_without_relying_on_a_public_repo(self):
        perms = self.workflow("foreman-janitor.yml")["jobs"]["janitor"]["permissions"]
        self.assertEqual(perms.get("checks"), "read")
        # What it already needed keeps working.
        for scope in ("actions", "issues", "pull-requests"):
            self.assertEqual(perms.get(scope), "write", scope)

    def test_builder_ends_with_a_hand_off_step_that_holds_the_write_access(self):
        doc = self.workflow("claude-build.yml")
        agent, handoff = doc["jobs"]["build"], doc["jobs"]["handoff"]
        # The agent keeps a read-only token; only the follow-up job can label and dispatch.
        writes = [scope for scope, level in agent["permissions"].items() if level == "write" and scope != "id-token"]
        self.assertEqual(writes, [])
        self.assertEqual(handoff["needs"], "build")
        self.assertEqual({k: handoff["permissions"][k] for k in ("pull-requests", "issues", "actions", "checks")},
                         {"pull-requests": "write", "issues": "write", "actions": "write", "checks": "read"})

    def test_hand_off_runs_after_a_failed_or_cancelled_agent_but_not_without_credentials(self):
        doc = self.workflow("claude-build.yml")
        cond = doc["jobs"]["handoff"]["if"]
        self.assertIn("always()", cond)
        self.assertIn("needs.build.outputs.creds == 'true'", cond)
        self.assertEqual(doc["jobs"]["build"]["outputs"]["creds"], "${{ steps.creds.outputs.ok }}")

    def test_hand_off_runs_the_janitor_script_from_master_never_pr_code(self):
        job = self.workflow("claude-build.yml")["jobs"]["handoff"]
        checkout = next(s for s in job["steps"] if s.get("uses", "").startswith("actions/checkout"))
        self.assertEqual(checkout["with"]["ref"], "master")
        step = next(s for s in job["steps"] if "foreman_janitor.py" in s.get("run", ""))
        self.assertEqual(step["run"], "python3 scripts/foreman_janitor.py")
        self.assertTrue(step["env"]["HANDOFF_NUMBER"])
        # The agent's own check and this job's check are not CI, or the PR would wait on itself.
        ignored = [n.strip() for n in step["env"]["HANDOFF_IGNORE"].split(",")]
        agent = self.workflow("claude-build.yml")["jobs"]["build"]
        self.assertEqual(sorted(ignored), sorted([agent["name"], job["name"]]))

    def test_agents_wait_for_ci_without_waiting_on_themselves(self):
        import json
        import yaml

        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows")
        for workflow, job_id in ((j.BUILD_WORKFLOW, "build"), (j.REVIEW_WORKFLOW, "foreman-review")):
            with open(os.path.join(root, workflow), encoding="utf-8") as f:
                job = yaml.safe_load(f)["jobs"][job_id]
            agent = next(s for s in job["steps"] if "claude-code-action" in s.get("uses", ""))
            env = json.loads(agent["with"]["settings"])["env"]
            ignored = [n.strip() for n in env["STOCKBOT_CHECKS_IGNORE"].split(",")]
            self.assertIn(job["name"], ignored, f"{workflow}: the agent would wait on its own check")
            self.assertGreaterEqual(int(env["BASH_MAX_TIMEOUT_MS"]), 60 * 60 * 1000,
                                    f"{workflow}: a CI wait would be cut short")


if __name__ == "__main__":
    unittest.main()
