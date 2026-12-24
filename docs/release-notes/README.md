# Release notes

One file per week, shown in the app under **What's new**. Adding a week is a docs-only change: add one file, and the next deploy shows it. No code or index file changes.

## File

Name it for the week's first day: `YYYY-MM-DD.md`.

```markdown
---
start: 2026-10-25
end: 2026-10-31
---
## New
- Items without a barcode: find or add them by name.

## Fixed
- History now lists changes in the right order.

## Behind the scenes
- Your data is backed up before every update.
```

Rules (CI fails a malformed file; the same parser, `frontend/src/whatsNew/parseWeek.ts`, runs in the app):

- The front matter has exactly `start` and `end`, as `YYYY-MM-DD`. `start <= end <= start + 6 days`, and the file name equals `start`.
- Only `## New`, `## Fixed` and `## Behind the scenes` are allowed, each at most once, in that order. Leave out any empty section, but keep at least one bullet.
- Everything else is a `- ` bullet of plain text. No Markdown, links or HTML: the characters `*`, `_`, backtick, `[`, `]`, `<` and `>` are rejected.
- A week with nothing user-visible gets no file.

## Style

Write in plain language a household member understands.

- Never name the app. Say "admin", not "operator".
- No PR or ticket numbers, code names or jargon. The full banned-word list is still owed; until it lands, avoid technical terms a household member wouldn't use.
- One sentence of 20 words or fewer per bullet.
- "Behind the scenes" is for changes people don't see directly, such as speed, backups and checks before updates. Keep each one short and in plain words.
- Start admin-only features with "For admins:". Every reader sees these bullets; there is no filtering by role.
- No "Coming soon" section and no promises about future work.
- Merge a week's file on green CI. Fix mistakes in a follow-up docs PR.

## These files are public

The built files are served without sign-in. Never put household data, names, item names or anything private in them.
