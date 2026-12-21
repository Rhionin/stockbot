#!/usr/bin/env python3
"""Re-dispatch foreman hand-offs whose label event never started a job.

The foreman loop is driven by labels (see docs/agents/foreman-loop.md). When a
label event doesn't start its job, nothing else notices. This script runs
from foreman-janitor.yml (after each agent run and hourly), finds items stuck behind a foreman:* label
with no run, and dispatches the workflow by hand. It uses no Claude tokens.

Decision logic is in plan(), a pure function over plain dicts, so the tests need
no network. JanitorClient is the only code that talks to GitHub.
"""

import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

GRACE = dt.timedelta(minutes=20)
STALLED_BUILD_AFTER = dt.timedelta(hours=3)
RETRY_WINDOW = dt.timedelta(hours=24)
MAX_JANITOR_COMMENTS = 2
MAX_BUILDERS = 3
# A reviewer run that ended this recently may still have its comment in flight.
REVIEW_FINISH_GRACE = dt.timedelta(minutes=1)
# A builder that ended this recently may still be about to hand off.
BUILDER_QUIET = dt.timedelta(minutes=30)
BUILDER_BRANCH = re.compile(r"^claude/(\d+)-")
BUILDER_PR_AUTHOR = "claude[bot]"
FAILED_CONCLUSIONS = {"failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"}

BUILD_WORKFLOW = "claude-build.yml"
REVIEW_WORKFLOW = "claude-review.yml"
ACTIVE_STATUSES = {"queued", "in_progress", "waiting", "requested", "pending"}
FOREMAN_LABELS = ["foreman:review", "foreman:changes", "foreman:building"]
COMMENT_PREFIX = "**[janitor]**"
BOT_LOGIN = "github-actions[bot]"
REVIEWER_PREFIX = "**[reviewer]**"
REVIEWER_BOT_LOGIN = "claude[bot]"
REVIEWING_COMMENT = f"{REVIEWER_PREFIX} Reviewing."
REVIEWER_STOPPED_PREFIX = f"{REVIEWER_PREFIX} Stopped"
STOPPED_COMMENT = f"{COMMENT_PREFIX} The reviewer stopped (see its comment above); needs a person."
NO_VERDICT_COMMENT = f"{COMMENT_PREFIX} Re-dispatched the reviewer: its last run ended without a verdict."
HANDOFF_COMMENT = "{prefix} Re-dispatched the {role}: its hand-off didn't start a job."
ORPHAN_REVIEW_COMMENT = f"{COMMENT_PREFIX} Handed to review (builder ended without a hand-off)."
ORPHAN_CHANGES_COMMENT = f"{COMMENT_PREFIX} CI is red and the builder ended without a hand-off; sent to the fixer."
CONFLICT_COMMENT = (
    f"{COMMENT_PREFIX} This PR conflicts with master, so its review can't start; "
    "sent to the fixer to merge master in."
)
GAVE_UP_COMMENT = f"{COMMENT_PREFIX} Re-dispatched twice in 24 hours without progress; needs a person."
# The builder workflow's own end-of-run step posts as the builder would, and
# marks its comments so a later run can count them.
BUILDER_PREFIX = "**[builder]**"
WORKFLOW_HANDOFF_MARK = "(hand-off by the workflow)"
BUILDER_READY_COMMENT = (
    f"{BUILDER_PREFIX} Ready for review. The run ended without handing off and CI is green, "
    f"so it was labelled foreman:review {WORKFLOW_HANDOFF_MARK}."
)
BUILDER_RED_COMMENT = (
    f"{BUILDER_PREFIX} Stopped: the run ended without handing off and CI is red, "
    f"so it was labelled foreman:changes for the fixer {WORKFLOW_HANDOFF_MARK}."
)
# How long the end-of-run step waits for the rest of CI to settle.
HANDOFF_CI_WAIT = dt.timedelta(minutes=30)
HANDOFF_POLL = dt.timedelta(seconds=30)


def parse_time(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


# The run-name formats set in claude-build.yml and claude-review.yml.
RUN_NAME = re.compile(r"^(?:Builder|Claude review) #(\d+)(?:\s|$)")


def run_title(run):
    return run.get("display_title") or run.get("name") or ""


def run_belongs(run, number, item_title):
    """Match a run to an item: new run-name format first, old issue-title runs second."""
    title = run_title(run)
    m = RUN_NAME.match(title)
    if m:
        return int(m.group(1)) == number
    return bool(item_title) and title == item_title


def is_active(run):
    return run.get("status") in ACTIVE_STATUSES


def runs_for(runs, item):
    return [r for r in runs if run_belongs(r, item["number"], item["title"])]


def started_since(runs, since):
    return any(parse_time(r["created_at"]) >= since for r in runs)


def review_outcome(item, run, now):
    """Judge the latest review run for a PR that still carries foreman:review.

    Returns ("skip", reason), ("block", reason) or ("redispatch", reason).
    """
    started = parse_time(run["created_at"])
    finished = parse_time(run.get("updated_at") or run["created_at"])
    outcomes = sorted(
        (t, body) for t, body in item.get("reviewer_comments", [])
        if t > started and body.strip() != REVIEWING_COMMENT
    )
    if outcomes:
        if outcomes[-1][1].startswith(REVIEWER_STOPPED_PREFIX):
            return "block", "reviewer stopped"
        return "skip", "reviewer left an outcome comment"
    if now - finished <= REVIEW_FINISH_GRACE:
        return "skip", "reviewer run finished moments ago"
    return "redispatch", "reviewer run ended without a verdict"


def retries_in_window(item, now):
    return sum(1 for t in item.get("janitor_comment_times", []) if now - t < RETRY_WINDOW)


def rule_for(item, now, build_runs, review_runs):
    """Return (role, workflow, inputs, label) when the item needs a dispatch, else (None, reason)."""
    labels = item["labels"]
    number = item["number"]
    for label in FOREMAN_LABELS:
        if label not in labels:
            continue
        label_time = item.get("label_times", {}).get(label)
        if label_time is None:
            return None, f"{label} has no label event"
        if now - label_time < GRACE:
            return None, f"{label} is newer than the grace period"
        mine_build = runs_for(build_runs, item)
        mine_review = runs_for(review_runs, item)

        if label == "foreman:review":
            if not item["is_pr"]:
                continue
            if item.get("draft"):
                return None, "draft PR"
            if any(is_active(r) for r in mine_review):
                return None, "reviewer already running"
            since_label = [r for r in mine_review if parse_time(r["created_at"]) >= label_time]
            handoff = HANDOFF_COMMENT.format(prefix=COMMENT_PREFIX, role="reviewer")
            if since_label:
                latest = max(since_label, key=lambda r: parse_time(r["created_at"]))
                verdict, reason = review_outcome(item, latest, now)
                if verdict == "skip":
                    return None, reason
                if verdict == "block":
                    return ("block", label, STOPPED_COMMENT, reason), None
                return ("reviewer", REVIEW_WORKFLOW, {"pr": str(number)}, label, NO_VERDICT_COMMENT), None
            return ("reviewer", REVIEW_WORKFLOW, {"pr": str(number)}, label, handoff), None

        if label == "foreman:changes":
            if not item["is_pr"]:
                continue
            if any(is_active(r) for r in mine_build):
                return None, "fixer already running"
            if started_since(mine_build, label_time):
                return None, "fixer already started after the label"
            return ("fixer", BUILD_WORKFLOW, {"number": str(number), "mode": "fix"}, label,
                    HANDOFF_COMMENT.format(prefix=COMMENT_PREFIX, role="fixer")), None

        if any(is_active(r) for r in mine_build):
            return None, "builder already running"
        if started_since(mine_build, now - STALLED_BUILD_AFTER):
            return None, "builder ran in the last 3 hours"
        mode = "fix" if item["is_pr"] else "build"
        role = "builder" if mode == "build" else "fixer"
        return (role, BUILD_WORKFLOW, {"number": str(number), "mode": mode}, label,
                HANDOFF_COMMENT.format(prefix=COMMENT_PREFIX, role=role)), None
    return None, "no foreman label to act on"


def builder_issue(head_ref):
    m = BUILDER_BRANCH.match(head_ref or "")
    return int(m.group(1)) if m else None


def ci_state(check_runs, ignore=()):
    """Reduce a head commit's check runs to "success", "failure" or "pending".

    Runs named in ignore (the builder's own job) are left out, since they are
    still running or red because of the very run that is asking.
    """
    check_runs = [c for c in check_runs if c.get("name") not in ignore]
    if not check_runs:
        return "pending"
    if any(c.get("status") != "completed" for c in check_runs):
        return "pending"
    if any(c.get("conclusion") in FAILED_CONCLUSIONS for c in check_runs):
        return "failure"
    return "success"


def builder_recently_active(item, build_runs, now):
    """A builder run for the PR or its issue is active or touched the run list recently."""
    numbers = {item["number"]}
    if item.get("issue_number"):
        numbers.add(item["issue_number"])
    for r in build_runs:
        m = RUN_NAME.match(run_title(r))
        if not m or int(m.group(1)) not in numbers:
            continue
        if is_active(r):
            return True
        latest = parse_time(r.get("updated_at") or r["created_at"])
        if now - latest < BUILDER_QUIET:
            return True
    return False


def orphan_rule(item, build_runs, now):
    """Backstop for a builder PR that carries no foreman label: (action dict) or (None, reason)."""
    if item.get("author") != BUILDER_PR_AUTHOR or not item.get("issue_number"):
        return None, "not a builder PR"
    if item.get("draft"):
        return None, "draft PR"
    if builder_recently_active(item, build_runs, now):
        return None, "builder ran in the last 30 minutes"
    state = item.get("ci", "pending")
    if state == "pending":
        return None, "CI still running"
    if retries_in_window(item, now) >= MAX_JANITOR_COMMENTS:
        return {"action": "block", "label": None, "reason": "re-dispatched twice in 24 hours",
                "comment": GAVE_UP_COMMENT}, None
    return ci_handoff(item["number"], state, ORPHAN_REVIEW_COMMENT, ORPHAN_CHANGES_COMMENT), None


def ci_handoff(number, state, review_comment, changes_comment):
    """The label, dispatch and comment that hand a PR on once CI has settled."""
    if state == "success":
        return {"action": "label", "label": "foreman:review", "comment": review_comment,
                "workflow": REVIEW_WORKFLOW, "inputs": {"pr": str(number)},
                "reason": "green CI and no hand-off"}
    return {"action": "label", "label": "foreman:changes", "comment": changes_comment,
            "workflow": BUILD_WORKFLOW, "inputs": {"number": str(number), "mode": "fix"},
            "reason": "red CI and no hand-off"}


def handoff_decision(pr, state, handoff_times, now):
    """What the builder's end-of-run step does for the PR its run left behind."""
    number = pr["number"]
    labels = [lb["name"] for lb in pr.get("labels", [])]
    if (pr.get("user") or {}).get("login") != BUILDER_PR_AUTHOR:
        return {"number": number, "action": "skip", "reason": "not a builder PR"}
    if pr.get("draft"):
        return {"number": number, "action": "skip", "reason": "draft PR"}
    if any(name.startswith("foreman:") for name in labels):
        return {"number": number, "action": "skip", "reason": "the builder already handed off"}
    if state == "pending":
        return {"number": number, "action": "skip",
                "reason": "CI is still running; the hourly janitor hands it off when it settles"}
    if sum(1 for t in handoff_times if now - t < RETRY_WINDOW) >= MAX_JANITOR_COMMENTS:
        return {"number": number, "action": "block", "label": None,
                "reason": "handed off twice in 24 hours", "comment": GAVE_UP_COMMENT}
    return {"number": number, **ci_handoff(number, state, BUILDER_READY_COMMENT, BUILDER_RED_COMMENT)}


def find_handoff_pr(client, number, mode):
    """The open PR a builder run for this issue (build) or PR (fix) worked on."""
    if mode == "fix":
        pr = client.pull(number)
    else:
        mine = [p for p in client.open_pulls() if builder_issue((p.get("head") or {}).get("ref")) == number]
        pr = max(mine, key=lambda p: p["number"], default=None)
    if not pr or pr.get("state", "open") != "open":
        return None
    return pr


def handoff(client, number, mode, ignore, dry_run, now, sleep=time.sleep, wait=HANDOFF_CI_WAIT,
            poll=HANDOFF_POLL):
    """End-of-run step for the builder: label a PR it left without a foreman label."""
    pr = find_handoff_pr(client, number, mode)
    if pr is None:
        print(f"#{number}: no open builder PR to hand off")
        return
    labels = [lb["name"] for lb in pr.get("labels", [])]
    if any(name.startswith("foreman:") for name in labels):
        print(f"#{pr['number']}: skip (the builder already handed off)")
        return
    waited = dt.timedelta()
    state = ci_state(client.check_runs(pr["head"]["sha"]), ignore)
    while state == "pending" and waited < wait:
        sleep(poll.total_seconds())
        waited += poll
        state = ci_state(client.check_runs(pr["head"]["sha"]), ignore)
    comments = client.comments(pr["number"], now - RETRY_WINDOW)
    times = [
        parse_time(c["created_at"]) for c in comments
        if c.get("user", {}).get("login") == BOT_LOGIN and WORKFLOW_HANDOFF_MARK in c.get("body", "")
    ]
    apply_decisions([handoff_decision(pr, state, times, now)], client, dry_run)


def plan(items, build_runs, review_runs, now):
    """Decide what to do for each item. Returns a list of decision dicts."""
    active_builders = sum(1 for r in build_runs if is_active(r))
    decisions = []
    for item in sorted(items, key=lambda i: i["number"]):
        number = item["number"]
        if "foreman:blocked" in item["labels"]:
            decisions.append({"number": number, "action": "skip", "reason": "labelled foreman:blocked"})
            continue
        if item.get("orphan"):
            found, why = orphan_rule(item, build_runs, now)
            if found is None:
                decisions.append({"number": number, "action": "skip", "reason": why})
            elif found.get("workflow") == BUILD_WORKFLOW and active_builders >= MAX_BUILDERS:
                decisions.append({"number": number, "action": "skip",
                                  "reason": f"{MAX_BUILDERS} builders already active; waiting for the next run"})
            else:
                if found.get("workflow") == BUILD_WORKFLOW:
                    active_builders += 1
                decisions.append({"number": number, **found})
            continue
        if item["is_pr"] and "foreman:review" in item["labels"] and not item.get("draft") and "mergeable" in item:
            if item["mergeable"] is None:
                decisions.append({"number": number, "action": "skip", "reason": "mergeability not known yet"})
                continue
            if item["mergeable"] is False:
                if active_builders >= MAX_BUILDERS:
                    decisions.append({"number": number, "action": "skip",
                                      "reason": f"{MAX_BUILDERS} builders already active; waiting for the next run"})
                    continue
                active_builders += 1
                decisions.append({"number": number, "action": "label", "label": "foreman:changes",
                                  "remove": "foreman:review", "comment": CONFLICT_COMMENT,
                                  "workflow": BUILD_WORKFLOW, "inputs": {"number": str(number), "mode": "fix"},
                                  "reason": "conflicts with master"})
                continue
        rule, reason = rule_for(item, now, build_runs, review_runs)
        if rule is None:
            decisions.append({"number": number, "action": "skip", "reason": reason})
            continue
        if rule[0] == "block":
            _, label, comment, reason = rule
            decisions.append({"number": number, "action": "block", "label": label,
                              "reason": reason, "comment": comment})
            continue
        role, workflow, inputs, label, comment = rule
        if retries_in_window(item, now) >= MAX_JANITOR_COMMENTS:
            decisions.append({"number": number, "action": "block", "label": label,
                              "reason": "re-dispatched twice in 24 hours", "comment": GAVE_UP_COMMENT})
            continue
        if workflow == BUILD_WORKFLOW:
            if active_builders >= MAX_BUILDERS:
                decisions.append({"number": number, "action": "skip",
                                  "reason": f"{MAX_BUILDERS} builders already active; waiting for the next run"})
                continue
            active_builders += 1
        decisions.append({"number": number, "action": "dispatch", "role": role,
                          "workflow": workflow, "inputs": inputs, "comment": comment,
                          "reason": f"{label} hand-off has no job"})
    return decisions


def apply_decisions(decisions, client, dry_run):
    dispatched = blocked = labelled = 0
    for d in decisions:
        n = d["number"]
        if d["action"] == "skip":
            print(f"#{n}: skip ({d['reason']})")
        elif d["action"] == "block":
            print(f"#{n}: block ({d['reason']})")
            blocked += 1
            if not dry_run:
                if d["label"]:
                    client.remove_label(n, d["label"])
                client.add_labels(n, ["foreman:blocked"])
                client.comment(n, d["comment"])
        elif d["action"] == "label":
            print(f"#{n}: label {d['label']} ({d['reason']})")
            labelled += 1
            if not dry_run:
                if d.get("remove"):
                    client.remove_label(n, d["remove"])
                client.add_labels(n, [d["label"]])
                client.dispatch(d["workflow"], d["inputs"])
                client.comment(n, d["comment"])
        else:
            print(f"#{n}: dispatch {d['workflow']} {json.dumps(d['inputs'], sort_keys=True)} ({d['reason']})")
            dispatched += 1
            if not dry_run:
                client.dispatch(d["workflow"], d["inputs"])
                client.comment(n, d["comment"])
    suffix = " (dry run, nothing changed)" if dry_run else ""
    print(f"Janitor summary: {len(decisions)} items, {dispatched} dispatched, {labelled} handed off, {blocked} blocked{suffix}")


class JanitorClient:
    def __init__(self, repo, token, api="https://api.github.com"):
        self.repo = repo
        self.token = token
        self.api = api

    def _request(self, method, path, body=None):
        url = path if path.startswith("http") else f"{self.api}/repos/{self.repo}{path}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "foreman-janitor",
        })
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = resp.read()
            link = resp.headers.get("Link", "")
        parsed = json.loads(payload) if payload else None
        return parsed, link

    def get_all(self, path):
        """GET every page of a list endpoint (or of a {"workflow_runs": [...]} wrapper)."""
        items = []
        url = path
        while url:
            data, link = self._request("GET", url)
            if isinstance(data, dict):
                data = data.get("workflow_runs", [])
            items.extend(data or [])
            match = re.search(r'<([^>]+)>;\s*rel="next"', link)
            url = match.group(1) if match else None
        return items

    def issues_with_label(self, label):
        q = urllib.parse.urlencode({"labels": label, "state": "open", "per_page": 100})
        return self.get_all(f"/issues?{q}")

    def pull(self, number):
        return self._request("GET", f"/pulls/{number}")[0]

    def label_events(self, number):
        return self.get_all(f"/issues/{number}/events?per_page=100")

    def comments(self, number, since):
        q = urllib.parse.urlencode({"per_page": 100, "since": since.strftime("%Y-%m-%dT%H:%M:%SZ")})
        return self.get_all(f"/issues/{number}/comments?{q}")

    def open_pulls(self):
        return self.get_all("/pulls?state=open&per_page=100")

    def check_runs(self, sha):
        runs = []
        url = f"/commits/{sha}/check-runs?per_page=100"
        while url:
            data, link = self._request("GET", url)
            runs.extend((data or {}).get("check_runs", []))
            match = re.search(r'<([^>]+)>;\s*rel="next"', link)
            url = match.group(1) if match else None
        return runs

    def workflow_runs(self, workflow):
        return self.get_all(f"/actions/workflows/{workflow}/runs?per_page=100")

    def dispatch(self, workflow, inputs):
        self._request("POST", f"/actions/workflows/{workflow}/dispatches", {"ref": "master", "inputs": inputs})

    def comment(self, number, body):
        self._request("POST", f"/issues/{number}/comments", {"body": body})

    def add_labels(self, number, labels):
        self._request("POST", f"/issues/{number}/labels", {"labels": labels})

    def remove_label(self, number, label):
        try:
            self._request("DELETE", f"/issues/{number}/labels/{urllib.parse.quote(label, safe='')}")
        except urllib.error.HTTPError as err:
            if err.code != 404:
                raise


def gather_items(client, now):
    """Collect open issues and PRs carrying a foreman label, with the facts plan() needs."""
    raw = {}
    for label in FOREMAN_LABELS:
        for issue in client.issues_with_label(label):
            raw[issue["number"]] = issue
    items = []
    for number, issue in raw.items():
        labels = [lb["name"] for lb in issue.get("labels", [])]
        is_pr = "pull_request" in issue
        pull = client.pull(number) if is_pr else {}
        label_times = {}
        for event in client.label_events(number):
            if event.get("event") == "labeled" and event.get("label", {}).get("name") in labels:
                when = parse_time(event["created_at"])
                name = event["label"]["name"]
                if name not in label_times or when > label_times[name]:
                    label_times[name] = when
        # A review run can be older than the retry window, so reach back to the label.
        since = min([now - RETRY_WINDOW, *label_times.values()])
        comments = client.comments(number, since)
        janitor_times = [
            parse_time(c["created_at"])
            for c in comments
            if c.get("user", {}).get("login") == BOT_LOGIN and c.get("body", "").startswith(COMMENT_PREFIX)
        ]
        reviewer_comments = [
            (parse_time(c["created_at"]), c["body"])
            for c in comments
            if c.get("user", {}).get("login") == REVIEWER_BOT_LOGIN and c.get("body", "").startswith(REVIEWER_PREFIX)
        ]
        items.append({
            "number": number,
            "title": issue.get("title", ""),
            "is_pr": is_pr,
            "draft": bool(pull.get("draft")),
            **({"mergeable": pull.get("mergeable")} if is_pr else {}),
            "labels": labels,
            "label_times": label_times,
            "janitor_comment_times": janitor_times,
            "reviewer_comments": reviewer_comments,
        })
    return items


def gather_orphans(client, now):
    """Open builder PRs with no foreman label, with the facts orphan_rule() needs."""
    items = []
    for pr in client.open_pulls():
        labels = [lb["name"] for lb in pr.get("labels", [])]
        issue = builder_issue(pr.get("head", {}).get("ref"))
        if issue is None or any(name.startswith("foreman:") for name in labels):
            continue
        comments = client.comments(pr["number"], now - RETRY_WINDOW)
        items.append({
            "number": pr["number"],
            "title": pr.get("title", ""),
            "is_pr": True,
            "orphan": True,
            "issue_number": issue,
            "author": (pr.get("user") or {}).get("login"),
            "draft": bool(pr.get("draft")),
            "labels": labels,
            "ci": ci_state(client.check_runs(pr["head"]["sha"])),
            "janitor_comment_times": [
                parse_time(c["created_at"]) for c in comments
                if c.get("user", {}).get("login") == BOT_LOGIN and c.get("body", "").startswith(COMMENT_PREFIX)
            ],
        })
    return items


def main(env=None, client=None, now=None):
    env = os.environ if env is None else env
    dry_run = env.get("DRY_RUN", "").lower() == "true"
    now = now or dt.datetime.now(dt.timezone.utc)
    client = client or JanitorClient(env["REPO"], env["GH_TOKEN"])
    try:
        if env.get("HANDOFF_NUMBER"):
            ignore = [n.strip() for n in env.get("HANDOFF_IGNORE", "").split(",") if n.strip()]
            handoff(client, int(env["HANDOFF_NUMBER"]), env.get("HANDOFF_MODE", "build"), ignore, dry_run, now)
            return 0
        items = gather_items(client, now) + gather_orphans(client, now)
        build_runs = client.workflow_runs(BUILD_WORKFLOW)
        review_runs = client.workflow_runs(REVIEW_WORKFLOW)
        apply_decisions(plan(items, build_runs, review_runs, now), client, dry_run)
    except urllib.error.URLError as err:
        print(f"GitHub API request failed: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
