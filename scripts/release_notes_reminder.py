#!/usr/bin/env python3
"""Open one issue while the weekly release notes are behind, close it once they are not.

The newest `end` date in docs/release-notes/ says how current the notes are. The
reminder is recognised by a hidden marker in its body and its bot author, so
nobody else's issue is ever edited or closed. Runs from
release-notes-reminder.yml with GITHUB_REPOSITORY and GH_TOKEN set.

DRY_RUN=true logs the action and writes nothing. TODAY (YYYY-MM-DD) and
RELEASE_NOTES_DIR override the clock and the folder for tests.
"""

import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

NOTES_DIR = Path(__file__).resolve().parent.parent / "docs" / "release-notes"
MAX_DAYS_BEHIND = 9
MARKER = "<!-- stockbot:release-notes-reminder -->"
BOT_LOGIN = "github-actions[bot]"
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FRONT_MATTER_LINE = re.compile(r"^(start|end): (.*)$")


class MalformedNotes(Exception):
    pass


def parse_date(path, key, value):
    if DATE.match(value):
        try:
            return dt.date.fromisoformat(value)
        except ValueError:
            pass
    raise MalformedNotes(f"{path.name}: {key} must be a real YYYY-MM-DD date, got {value!r}.")


def week_end(path):
    """The week file's `end`, under the front matter rules in docs/release-notes/README.md."""
    lines = path.read_text(encoding="utf-8").replace("\r\n", "\n").split("\n")
    if lines[0] != "---" or "---" not in lines[1:]:
        raise MalformedNotes(f"{path.name}: needs a front matter block between --- lines.")
    values = {}
    for line in lines[1:lines.index("---", 1)]:
        match = FRONT_MATTER_LINE.match(line.rstrip())
        if not match or match[1] in values:
            raise MalformedNotes(f"{path.name}: unexpected front matter line {line!r}.")
        values[match[1]] = match[2].strip()
    if set(values) != {"start", "end"}:
        raise MalformedNotes(f"{path.name}: front matter needs both start and end.")
    start, end = (parse_date(path, key, values[key]) for key in ("start", "end"))
    if not start <= end <= start + dt.timedelta(days=6):
        raise MalformedNotes(f"{path.name}: end must be on or after start and within 6 days of it.")
    if path.name != f"{start.isoformat()}.md":
        raise MalformedNotes(f"{path.name}: the file name must be {start.isoformat()}.md.")
    return end


def newest_end(folder):
    """The latest `end` across the week files, or None when there are none."""
    if not folder.is_dir():
        raise MalformedNotes(f"{folder} is not a folder.")
    return max((week_end(p) for p in sorted(folder.glob("*.md")) if p.name != "README.md"), default=None)


def gh_get(path):
    out = subprocess.run(["gh", "api", path], check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def gh_send(method, path, payload):
    subprocess.run(["gh", "api", "-X", method, path, "--input", "-"], input=json.dumps(payload),
                   check=True, capture_output=True, text=True)


def is_reminder(issue):
    return ("pull_request" not in issue
            and (issue.get("user") or {}).get("login") == BOT_LOGIN
            and MARKER in (issue.get("body") or ""))


def open_reminders(repo):
    found, page = [], 1
    while True:
        batch = gh_get(f"repos/{repo}/issues?state=open&per_page=100&page={page}")
        found.extend(i for i in batch if is_reminder(i))
        if len(batch) < 100:
            return sorted(found, key=lambda i: i["number"])
        page += 1


def plan(repo, end, today, reminders):
    """The writes to make, as (log line, method, path, payload)."""
    days = (today - end).days
    base = f"repos/{repo}/issues"
    if days <= MAX_DAYS_BEHIND:
        comment = f"The release notes are current again: the newest ones end on {end}. Closing."
        writes = []
        for issue in reminders:
            number = issue["number"]
            writes.append((f"comment on #{number}", "POST", f"{base}/{number}/comments", {"body": comment}))
            writes.append((f"close #{number}", "PATCH", f"{base}/{number}",
                           {"state": "closed", "state_reason": "completed"}))
        return writes
    title = f"Release notes are {days} days behind"
    body = (f"The newest release notes end on {end}, {days} days ago. Add this week's file under "
            "docs/release-notes/ (see its README). This issue closes itself once fresh notes are on "
            f"master.\n\n{MARKER}")
    if not reminders:
        owner = repo.split("/")[0]
        return [(f"open {title!r} assigned to {owner}", "POST", base,
                 {"title": title, "body": body, "assignees": [owner]})]
    issue = reminders[0]
    if issue.get("title") == title and issue.get("body") == body:
        return []
    return [(f"update #{issue['number']} to {title!r}", "PATCH", f"{base}/{issue['number']}",
             {"title": title, "body": body})]


def main(env):
    repo = env.get("GITHUB_REPOSITORY") or "Rhionin/stockbot"
    dry_run = env.get("DRY_RUN", "").lower() == "true"
    today = dt.date.fromisoformat(env["TODAY"]) if env.get("TODAY") else dt.datetime.now(dt.timezone.utc).date()
    try:
        end = newest_end(Path(env.get("RELEASE_NOTES_DIR") or NOTES_DIR))
    except MalformedNotes as err:
        print(f"Malformed release notes: {err}", file=sys.stderr)
        return 1
    if end is None:
        print("No week files; nothing to do.")
        return 0
    print(f"Newest release notes end on {end}, {(today - end).days} days before {today}.")
    writes = plan(repo, end, today, open_reminders(repo))
    if not writes:
        print("Nothing to change.")
    for description, method, path, payload in writes:
        if dry_run:
            print(f"Dry run, would {description}.")
            continue
        gh_send(method, path, payload)
        print(f"Done: {description}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(os.environ))
