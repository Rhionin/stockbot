#!/usr/bin/env python3
"""Run release_notes_reminder.py against fixture notes and a fake `gh` that records its writes."""

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "release_notes_reminder.py")
REPO = "Rhionin/stockbot"
BOT = "github-actions[bot]"
MARKER = "<!-- stockbot:release-notes-reminder -->"
END = "2026-12-19"
NINE_DAYS = "2026-12-28"
TEN_DAYS = "2026-12-29"

FAKE_GH = """#!/usr/bin/env python3
import json, sys
here = sys.argv[0]
args = sys.argv[1:]
assert args[0] == "api", args
if "-X" in args:
    call = {"method": args[2], "path": args[3], "payload": json.load(sys.stdin)}
    with open(here + ".calls", "a") as f:
        f.write(json.dumps(call) + "\\n")
    print("{}")
else:
    path, query = args[1].split("?")
    assert path.endswith("/issues") and "state=open" in query and "per_page=100" in query, args
    page = int(query.split("&page=")[1])
    issues = json.load(open(here + ".json"))
    print(json.dumps(issues[(page - 1) * 100:page * 100]))
"""


def week(start, end):
    return f"---\nstart: {start}\nend: {end}\n---\n## New\n- Something.\n"


FRESH_WEEKS = {"2026-12-06.md": week("2026-12-06", "2026-12-12"), "2026-12-13.md": week("2026-12-13", END)}


def issue(number, login=BOT, body=f"Old words.\n\n{MARKER}", title="Release notes are 10 days behind", **extra):
    return {"number": number, "title": title, "body": body, "user": {"login": login}, **extra}


class ReminderTest(unittest.TestCase):
    def run_reminder(self, today, issues=(), files=None, dry_run=False):
        with tempfile.TemporaryDirectory() as tmp:
            notes = os.path.join(tmp, "notes")
            os.mkdir(notes)
            for name, text in {"README.md": "# Release notes\n", **(FRESH_WEEKS if files is None else files)}.items():
                with open(os.path.join(notes, name), "w") as f:
                    f.write(text)
            gh = os.path.join(tmp, "gh")
            with open(gh, "w") as f:
                f.write(FAKE_GH)
            with open(gh + ".json", "w") as f:
                json.dump(list(issues), f)
            os.chmod(gh, os.stat(gh).st_mode | stat.S_IEXEC)
            env = {**os.environ, "PATH": tmp + os.pathsep + os.environ["PATH"], "GITHUB_REPOSITORY": REPO,
                   "TODAY": today, "RELEASE_NOTES_DIR": notes, "DRY_RUN": "true" if dry_run else "false"}
            result = subprocess.run([sys.executable, SCRIPT], env=env, capture_output=True, text=True)
            calls = []
            if os.path.exists(gh + ".calls"):
                with open(gh + ".calls") as f:
                    calls = [json.loads(line) for line in f]
            return result, calls

    def writes(self, today, **kwargs):
        result, calls = self.run_reminder(today, **kwargs)
        self.assertEqual(result.returncode, 0, result.stderr)
        return calls

    def test_nine_days_writes_nothing(self):
        self.assertEqual(self.writes(NINE_DAYS), [])

    def test_ten_days_opens_one_issue_assigned_to_the_owner(self):
        calls = self.writes(TEN_DAYS)
        self.assertEqual(len(calls), 1, calls)
        self.assertEqual((calls[0]["method"], calls[0]["path"]), ("POST", f"repos/{REPO}/issues"))
        payload = calls[0]["payload"]
        self.assertEqual(payload["title"], "Release notes are 10 days behind")
        self.assertEqual(payload["assignees"], ["Rhionin"])
        self.assertIn(
            "The newest release notes end on 2026-12-19, 10 days ago. Add this week's file under "
            "docs/release-notes/ (see its README). This issue closes itself once fresh notes are on master.",
            payload["body"])
        self.assertIn(MARKER, payload["body"])

    def test_an_open_reminder_is_updated_not_duplicated(self):
        # The reminder sits on the second page, behind a full page of other issues.
        others = [issue(n, login="someone", body="Unrelated.") for n in range(1, 101)]
        calls = self.writes("2026-12-31", issues=others + [issue(105)])
        self.assertEqual([(c["method"], c["path"]) for c in calls], [("PATCH", f"repos/{REPO}/issues/105")])
        self.assertEqual(calls[0]["payload"]["title"], "Release notes are 12 days behind")
        self.assertIn("12 days ago", calls[0]["payload"]["body"])

    def test_a_reminder_already_up_to_date_is_left_as_it_is(self):
        opened = self.writes(TEN_DAYS)[0]["payload"]
        self.assertEqual(self.writes(TEN_DAYS, issues=[issue(5, body=opened["body"], title=opened["title"])]), [])

    def test_lookalikes_are_left_alone_and_a_real_reminder_is_opened(self):
        lookalikes = [
            issue(3, login="stranger"),
            issue(4, body="Same title, no marker."),
            issue(6, pull_request={"url": "x"}),
        ]
        calls = self.writes(TEN_DAYS, issues=lookalikes)
        self.assertEqual([(c["method"], c["path"]) for c in calls], [("POST", f"repos/{REPO}/issues")])
        self.assertEqual(self.writes(NINE_DAYS, issues=lookalikes), [])

    def test_fresh_notes_comment_on_and_close_the_reminder(self):
        calls = self.writes(NINE_DAYS, issues=[issue(3, login="stranger"), issue(8)])
        self.assertEqual([(c["method"], c["path"]) for c in calls],
                         [("POST", f"repos/{REPO}/issues/8/comments"), ("PATCH", f"repos/{REPO}/issues/8")])
        self.assertIn(END, calls[0]["payload"]["body"])
        self.assertEqual(calls[1]["payload"]["state"], "closed")

    def test_fresh_notes_without_a_reminder_write_nothing(self):
        self.assertEqual(self.writes(TEN_DAYS, files={"2026-12-20.md": week("2026-12-20", "2026-12-26")}), [])

    def test_no_week_files_does_nothing(self):
        self.assertEqual(self.writes(TEN_DAYS, issues=[issue(8)], files={}), [])

    def test_malformed_files_fail_without_writing(self):
        bad = {
            "no front matter": {"2026-12-20.md": "## New\n- Something.\n"},
            "unclosed": {"2026-12-20.md": "---\nstart: 2026-12-20\nend: 2026-12-26\n"},
            "no end": {"2026-12-20.md": "---\nstart: 2026-12-20\n---\n"},
            "not a date": {"2026-12-20.md": week("2026-12-20", "soon")},
            "impossible date": {"2026-12-20.md": week("2026-12-20", "2026-13-01")},
            "end before start": {"2026-12-20.md": week("2026-12-20", "2026-12-19")},
            "wrong name": {"next-week.md": week("2026-12-20", "2026-12-26")},
        }
        for name, files in bad.items():
            with self.subTest(name):
                # Beside good stale files and an open reminder, so there is something to write.
                result, calls = self.run_reminder(TEN_DAYS, issues=[issue(8)], files={**FRESH_WEEKS, **files})
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn("Malformed release notes", result.stderr)
                self.assertEqual(calls, [])

    def test_dry_run_reports_and_writes_nothing(self):
        for issues, action in (([], "would open"), ([issue(8)], "would update #8")):
            result, calls = self.run_reminder("2026-12-31", issues=issues, dry_run=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(action, result.stdout)
            self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
