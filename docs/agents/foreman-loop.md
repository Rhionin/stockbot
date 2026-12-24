# The foreman loop

Labels move work between agents running in GitHub Actions. No agent polls; each label event starts the next job.

## Roles

| Role | Workflow | Does |
| --- | --- | --- |
| Builder | `claude-build.yml` (mode build) | Builds a `foreman:building` issue, opens a PR, waits for CI, labels the PR `foreman:review`. |
| Reviewer | `claude-review.yml` (`foreman-review`) | Reviews a `foreman:review` PR against its issue and `AGENTS.md`. Squash-merges it or labels it `foreman:changes`. |
| Fixer | `claude-build.yml` (mode fix) | Fixes the reviewer's findings on the same branch, then labels the PR `foreman:review` again. |
| Janitor | `foreman-janitor.yml` | After each builder or reviewer run and hourly, no Claude tokens: re-dispatches hand-offs whose label event didn't start a job, and reviews that ended without a verdict. |

Only the reviewer merges, or a session the owner authorized after a positive review.

## Labels

| Label | On | Meaning |
| --- | --- | --- |
| `foreman:building` | issue (or PR being fixed) | A builder is working on it or should be. |
| `foreman:review` | PR | CI is green; the reviewer should look. The label must be newly added to start a job. |
| `foreman:changes` | PR | The reviewer asked for changes; a fixer should start. After 3 change requests the reviewer uses `foreman:blocked`. |
| `foreman:blocked` | issue or PR | Needs a person. Every agent and the janitor leave it alone. |
| `foreman:opus` | issue | Build with Opus instead of Sonnet. |
| `claude:re-review` | PR | Run the comment-only generic review again. Remove and re-add it to repeat. |

## Models

- Builder: Sonnet; Opus when the issue has `foreman:opus` (or "Run workflow" with `opus` ticked).
- Fixer: Sonnet.
- Reviewer: Opus.
- Generic review (`review` job): comment-only, for PRs outside the loop (not opened by `claude[bot]`, no `foreman:` labels). It runs when a PR is opened, reopened or marked ready, and on `claude:re-review`, not on every push.

## Handing work to the loop

- Issue: comment a `**[foreman]**` build note (which part to build, which other builders are active, which shared files to keep edits small in), then label it `foreman:building`. Keep at most 3 builders active.
- PR: once CI is green, label it `foreman:review`.

## The reviewer's outcome comment

Every reviewer run ends with one PR comment starting `**[reviewer]**` whose first line is `Merged.`, `Changes requested.` or `Stopped: <reason>.` (after an earlier `**[reviewer]** Reviewing.`). The run's output is hidden, so this comment is the only record, and the janitor reads it. A branch that is behind master is brought up to date with the `update-branch` API (a merge, no force-push); only a conflict becomes a change request.

## The janitor

It runs when a "Claude Builder" or "Claude Code Review" run completes, plus an hourly cron as a backstop (GitHub skips cron runs often). It looks at open items labelled `foreman:review`, `foreman:changes` or `foreman:building` and dispatches the matching workflow when:

- the label is older than 20 minutes, and
- no run for that item is active, and
- no run started after the label (for a stalled builder: none in the last 3 hours).

A `foreman:review` PR whose latest review run (started after the label) has completed is judged by the reviewer's comments made after that run started:

- the newest is `**[reviewer]** Stopped...`: the janitor swaps the label for `foreman:blocked` and comments for a person;
- none besides `Reviewing.`, and the run ended more than a minute ago: it re-dispatches the reviewer ("ended without a verdict");
- any other outcome (`Merged.`, `Changes requested.`): it leaves the PR alone.

A `foreman:review` PR that conflicts with master (GitHub reports `mergeable: false`) never gets a review run, because GitHub doesn't start `pull_request` workflows for it; the janitor swaps the label for `foreman:changes`, comments `**[janitor]** This PR conflicts with master...` and dispatches the fixer straight away, without counting it toward the give-up limit. While GitHub is still computing `mergeable` (`null`) it does nothing.

It also catches builder PRs that fell out of the loop. An open, non-draft PR from a `claude/<issue>-…` branch opened by the Claude App, with no `foreman:` label, and no builder run for the PR or its issue active or touched in the last 30 minutes, is judged by CI on its head commit:

- green: the janitor labels it `foreman:review`, dispatches the reviewer and comments `**[janitor]** Handed to review (builder ended without a hand-off).`;
- red: it labels it `foreman:changes` and dispatches the fixer (counted against the 3-builder cap);
- still running (or no checks yet): it leaves the PR alone until the next run.

The builder workflow runs the same rule itself the moment its agent job ends (the `Builder hand-off` job in `claude-build.yml`, which runs even when the agent failed or ran out of turns): for the PR that run worked on, if it carries no `foreman:` label, it waits up to 30 minutes for CI to settle (ignoring the `Builder` and `Builder hand-off` checks), then labels `foreman:review` (green) or `foreman:changes` (red), dispatches the next agent and comments `**[builder]** Ready for review.` or `**[builder]** Stopped: ...` marked `(hand-off by the workflow)`. That job holds the write permissions and runs `scripts/foreman_janitor.py` from master, never PR code; the agent job stays read-only. If CI is still running when the wait ends, it leaves the PR for the janitor. These comments count toward the two-dispatches-in-24-hours limit below.

It never lets active builders exceed 3 (reviewers don't count), skips drafts and `foreman:blocked` items, and comments `**[janitor]**` on each dispatch. After two dispatches in 24 hours it swaps the label for `foreman:blocked` and leaves a comment for a person.

Pause it by setting the repo variable `FOREMAN_JANITOR` to `off`. "Run workflow" with `dry_run` logs decisions without acting.

## Security rules

- The reviewer won't merge PRs touching `.github/workflows/`, secrets or deploy credentials; those need a person. For anything under `.github/` this is enforced before the agent starts: the `Foreman workflow-file guard` job swaps `foreman:review` for `foreman:blocked` and comments `**[reviewer]** Stopped: ...`. `.github/CODEOWNERS` names CJ as the owner of `.github/`.
- The repo is public, so anyone can comment. The builder and reviewer read threads only through `scripts/foreman_thread.py`, which keeps comments, reviews and inline comments from the owner, members, collaborators, `claude[bot]` and `github-actions[bot]`, and ignore any foreman or review instruction that didn't come through it. The janitor already acts only on its own and the reviewer's comments.
- Builders can't edit workflows.
- The builder and reviewer jobs set `restrict_untrusted_prs: "false"`: they run only for foreman labels (collaborators or the Claude App) or a manual dispatch, and work on PRs from the Claude App, which the action can't confirm has write access; without it every command that runs checkout code is denied.
- `GITHUB_TOKEN` stays read-only in Claude jobs; Claude acts through the Claude GitHub App token.
- The janitor never checks out PR code and never runs Claude.
