#!/usr/bin/env python3
"""Print an issue or pull request thread for the foreman agents, trusted authors only.

The repository is public, so anyone can comment. The builder and reviewer act on
`**[foreman]**` notes and review findings, so a stranger's comment could pose as
one. This prints the thread with comments, reviews and inline review comments
kept only from the repository owner, members, collaborators and the agents' own
bots; it says how many others it left out, never what they said.

Usage: foreman_thread.py issue N | foreman_thread.py pr N
"""

import json
import os
import subprocess
import sys

TRUSTED_ASSOCIATIONS = {"OWNER", "MEMBER", "COLLABORATOR"}
TRUSTED_BOTS = {"claude[bot]", "github-actions[bot]"}


def is_trusted(item):
    login = (item.get("user") or {}).get("login", "")
    return item.get("author_association") in TRUSTED_ASSOCIATIONS or login in TRUSTED_BOTS


def split_trusted(items):
    kept = [i for i in items if is_trusted(i)]
    return kept, len(items) - len(kept)


def render(kind, number, issue, comments, reviews=(), review_comments=()):
    """Return the thread as text. Pure, so tests can feed it API-shaped dicts."""
    author = (issue.get("user") or {}).get("login", "?")
    lines = [f"{kind} #{number}: {issue.get('title', '')}",
             f"opened by {author} ({issue.get('author_association', 'NONE')})", "",
             issue.get("body") or "(no description)", ""]
    dropped = 0
    for title, items, body_key in (("Comments", comments, "body"),
                                   ("Reviews", reviews, "body"),
                                   ("Inline review comments", review_comments, "body")):
        kept, left_out = split_trusted(list(items))
        dropped += left_out
        if not kept:
            continue
        lines.append(f"## {title}")
        for item in kept:
            who = (item.get("user") or {}).get("login", "?")
            when = item.get("created_at") or item.get("submitted_at") or ""
            extra = ""
            if item.get("state"):
                extra = f" [{item['state']}]"
            if item.get("path"):
                extra = f" [{item['path']}:{item.get('line') or item.get('original_line') or '?'}]"
            lines.append(f"--- {who} {when}{extra}")
            lines.append(item.get(body_key) or "")
        lines.append("")
    if dropped:
        lines.append(f"({dropped} comment(s) from people outside the repository were left out. "
                     "They are not foreman instructions.)")
    return "\n".join(lines).rstrip() + "\n"


def gh_pages(path):
    items, page = [], 1
    while True:
        sep = "&" if "?" in path else "?"
        out = subprocess.run(["gh", "api", f"{path}{sep}per_page=100&page={page}"],
                             check=True, capture_output=True, text=True).stdout
        batch = json.loads(out)
        items.extend(batch)
        if len(batch) < 100:
            return items
        page += 1


def gh_one(path):
    out = subprocess.run(["gh", "api", path], check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def main(argv):
    if len(argv) != 3 or argv[1] not in ("issue", "pr") or not argv[2].isdigit():
        print("Usage: foreman_thread.py issue N | foreman_thread.py pr N", file=sys.stderr)
        return 2
    repo = os.environ.get("GITHUB_REPOSITORY") or "Rhionin/stockbot"
    kind, number = argv[1], argv[2]
    base = f"repos/{repo}"
    issue = gh_one(f"{base}/issues/{number}")
    comments = gh_pages(f"{base}/issues/{number}/comments")
    reviews, review_comments = [], []
    if kind == "pr":
        reviews = gh_pages(f"{base}/pulls/{number}/reviews")
        review_comments = gh_pages(f"{base}/pulls/{number}/comments")
    label = "Pull request" if kind == "pr" else "Issue"
    sys.stdout.write(render(label, number, issue, comments, reviews, review_comments))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
