#!/usr/bin/env python3
"""Re-dispatch foreman hand-offs whose label event never started a job.

The foreman loop is driven by labels (see docs/agents/foreman-loop.md). When a
label event doesn't start its job, nothing else notices. This script runs
hourly from foreman-janitor.yml, finds items stuck behind a foreman:* label
with no run, and dispatches the workflow by hand. It uses no Claude tokens.

Decision logic is in plan(), a pure function over plain dicts, so the tests need
no network. JanitorClient is the only code that talks to GitHub.
"""

import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

GRACE = dt.timedelta(minutes=20)
STALLED_BUILD_AFTER = dt.timedelta(hours=3)
RETRY_WINDOW = dt.timedelta(hours=24)
MAX_JANITOR_COMMENTS = 2
MAX_BUILDERS = 3

BUILD_WORKFLOW = "claude-build.yml"
REVIEW_WORKFLOW = "claude-review.yml"
ACTIVE_STATUSES = {"queued", "in_progress", "waiting", "requested", "pending"}
FOREMAN_LABELS = ["foreman:review", "foreman:changes", "foreman:building"]
COMMENT_PREFIX = "**[janitor]**"
BOT_LOGIN = "github-actions[bot]"
GAVE_UP_COMMENT = f"{COMMENT_PREFIX} Re-dispatched twice in 24 hours without progress; needs a person."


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
            if started_since(mine_review, label_time):
                return None, "reviewer already started after the label"
            return ("reviewer", REVIEW_WORKFLOW, {"pr": str(number)}, label), None

        if label == "foreman:changes":
            if not item["is_pr"]:
                continue
            if any(is_active(r) for r in mine_build):
                return None, "fixer already running"
            if started_since(mine_build, label_time):
                return None, "fixer already started after the label"
            return ("fixer", BUILD_WORKFLOW, {"number": str(number), "mode": "fix"}, label), None

        if any(is_active(r) for r in mine_build):
            return None, "builder already running"
        if started_since(mine_build, now - STALLED_BUILD_AFTER):
            return None, "builder ran in the last 3 hours"
        mode = "fix" if item["is_pr"] else "build"
        return ("builder" if mode == "build" else "fixer", BUILD_WORKFLOW,
                {"number": str(number), "mode": mode}, label), None
    return None, "no foreman label to act on"


def plan(items, build_runs, review_runs, now):
    """Decide what to do for each item. Returns a list of decision dicts."""
    active_builders = sum(1 for r in build_runs if is_active(r))
    decisions = []
    for item in sorted(items, key=lambda i: i["number"]):
        number = item["number"]
        if "foreman:blocked" in item["labels"]:
            decisions.append({"number": number, "action": "skip", "reason": "labelled foreman:blocked"})
            continue
        rule, reason = rule_for(item, now, build_runs, review_runs)
        if rule is None:
            decisions.append({"number": number, "action": "skip", "reason": reason})
            continue
        role, workflow, inputs, label = rule
        if retries_in_window(item, now) >= MAX_JANITOR_COMMENTS:
            decisions.append({"number": number, "action": "block", "label": label,
                              "reason": "re-dispatched twice in 24 hours"})
            continue
        if workflow == BUILD_WORKFLOW:
            if active_builders >= MAX_BUILDERS:
                decisions.append({"number": number, "action": "skip",
                                  "reason": f"{MAX_BUILDERS} builders already active; waiting for the next run"})
                continue
            active_builders += 1
        decisions.append({"number": number, "action": "dispatch", "role": role,
                          "workflow": workflow, "inputs": inputs, "reason": f"{label} hand-off has no job"})
    return decisions


def apply_decisions(decisions, client, dry_run):
    dispatched = blocked = 0
    for d in decisions:
        n = d["number"]
        if d["action"] == "skip":
            print(f"#{n}: skip ({d['reason']})")
        elif d["action"] == "block":
            print(f"#{n}: block ({d['reason']})")
            blocked += 1
            if not dry_run:
                client.remove_label(n, d["label"])
                client.add_labels(n, ["foreman:blocked"])
                client.comment(n, GAVE_UP_COMMENT)
        else:
            print(f"#{n}: dispatch {d['workflow']} {json.dumps(d['inputs'], sort_keys=True)} ({d['reason']})")
            dispatched += 1
            if not dry_run:
                client.dispatch(d["workflow"], d["inputs"])
                client.comment(n, f"{COMMENT_PREFIX} Re-dispatched the {d['role']}: its hand-off didn't start a job.")
    suffix = " (dry run, nothing changed)" if dry_run else ""
    print(f"Janitor summary: {len(decisions)} items, {dispatched} dispatched, {blocked} blocked{suffix}")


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
        label_times = {}
        for event in client.label_events(number):
            if event.get("event") == "labeled" and event.get("label", {}).get("name") in labels:
                when = parse_time(event["created_at"])
                name = event["label"]["name"]
                if name not in label_times or when > label_times[name]:
                    label_times[name] = when
        janitor_times = [
            parse_time(c["created_at"])
            for c in client.comments(number, now - RETRY_WINDOW)
            if c.get("user", {}).get("login") == BOT_LOGIN and c.get("body", "").startswith(COMMENT_PREFIX)
        ]
        items.append({
            "number": number,
            "title": issue.get("title", ""),
            "is_pr": is_pr,
            "draft": bool(client.pull(number).get("draft")) if is_pr else False,
            "labels": labels,
            "label_times": label_times,
            "janitor_comment_times": janitor_times,
        })
    return items


def main(env=None, client=None, now=None):
    env = os.environ if env is None else env
    dry_run = env.get("DRY_RUN", "").lower() == "true"
    now = now or dt.datetime.now(dt.timezone.utc)
    client = client or JanitorClient(env["REPO"], env["GH_TOKEN"])
    try:
        items = gather_items(client, now)
        build_runs = client.workflow_runs(BUILD_WORKFLOW)
        review_runs = client.workflow_runs(REVIEW_WORKFLOW)
        apply_decisions(plan(items, build_runs, review_runs, now), client, dry_run)
    except urllib.error.URLError as err:
        print(f"GitHub API request failed: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
