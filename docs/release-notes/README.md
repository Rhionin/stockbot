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

Plain language a household member understands. No PR or ticket numbers, code names, jargon or app name. Prefix admin-only features with "For admins:".

## These files are public

The built files are served without sign-in. Never put household data, names, item names or anything private in them.
