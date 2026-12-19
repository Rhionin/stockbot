# CI setup metrics

`scripts/ci-browser-setup.sh` makes up to three attempts at Poppler and Playwright browser installation. Each attempt has a root-owned 180-second deadline. It retries when the evidence is a DNS failure, a transient connection failure or a missed deadline, and logs a `ci_browser_setup` record per attempt. The `CI setup metrics` workflow (`.github/workflows/ci-setup-metrics.yml`) collects those records, and the equivalent step outcomes from before adoption, so the policy can be judged on evidence. It measures; it does not decide. Adopting, keeping or reverting the retry stays a human review.

## What it does

- Runs daily (10:23 UTC) and on demand (`workflow_dispatch`, optional `since` date to backfill).
- Reads `ci.yml` runs, every run attempt, their jobs and job logs through the Actions API with a read-only token scope. It never checks out or runs code from a pull request branch, and it does not use any secret beyond the workflow's own `GITHUB_TOKEN`.
- Upserts one row per setup-step invocation into `invocations.jsonl` and regenerates `report.md`, both committed to the `ci-setup-metrics` branch. The run's job summary shows the same report.
- Is harness-neutral. Evidence is the Actions run, never the branch name or the author, so Warp, Cursor, Codex, another agent or a person are measured alike.

## Where the data lives

| What | Where |
| --- | --- |
| Current report | `report.md` on the `ci-setup-metrics` branch |
| Dataset | `invocations.jsonl` on that branch, one JSON row per invocation |
| Definitions and retention | `README.md` on that branch, and this page |

The report is regenerated on every run; the dataset is the history. The branch is an ordinary git branch kept indefinitely, so each run's commit is a snapshot you can diff. Source logs are not kept: they expire under the repository's Actions log retention. A row already collected survives that, and a collection window that reaches back past retention shows the missing runs as `unknown` in the coverage line instead of dropping them or counting them as successes.

The dataset and report contain only derived fields: attempt records, booleans for "DNS text seen" and "permanent-error text seen", timings, run and job links. No log text is stored or published.

## Definitions

- **Invocation**: one setup step that ran, identified by run, run attempt, job and step number. Skipped steps are not invocations. Each attempt of a re-run is its own invocation, so a green re-run does not erase an earlier failure.
- **Era**: `wrapper` when the step's log header shows it ran `scripts/ci-browser-setup.sh`, otherwise `direct` (the original single command). It is read from the log, not inferred from dates or branches. `direct` is the baseline, `wrapper` the candidate.
- **Terminal DNS failure**: the step failed with DNS output and no permanent-error output. The `direct` era is classified from step output with the wrapper's own DNS pattern, so both eras use the same definition. The baseline has no structured records, so recovery is not defined for it and the report says so.
- **Recovered**: the first attempt had a DNS failure and a later attempt succeeded.
- **Recovered after a timeout or transient failure**: the first attempt hit the attempt deadline or a transient connection failure (no DNS evidence) and a later attempt succeeded. It has its own row so the DNS recovery rate keeps its denominator. Records written before the wrapper retried these lack the `timed_out` and `transient_failure` fields and are read as `false`.
- **Elapsed**: step start to finish from the Actions API, which includes the wrapper's retry waits (15 s, then 30 s) that its per-attempt `duration_seconds` leaves out. Median and p95 use successful steps; p95 appears only with at least 20 samples.
- **Non-DNS timeout**: the step ended on the wrapper's 180-second attempt deadline (status 124, or 137 once the deadline had passed) with no DNS evidence, after every retry. This is the rollout guardrail: if healthy cold installs start hitting it, the cap is too tight.
- **Not classified**: `cancelled`, `no_final_record` (the wrapper was killed before its closing record) and `unknown` (log missing, expired or unparsable). They are listed separately and kept out of every rate, and the coverage line (observed / all invocations) says how much is missing.
- **Outage episode**: initial DNS failures that start within 60 minutes of each other are one episode. They share a cause, so a cluster across several pull requests counts as one incident, not several.

Modes are reported separately, with the browser-cache path where it applies: `chromium` runs on a cache miss (cold install), `chromium-deps` on a cache hit (warm), and `poppler` has no cache.

## Reading it

Rates always show their counts. Read a rate with a handful of observations as "no evidence yet", not as a result. Nothing here supports a claim about cost savings, production recovery rates or a better agent harness until enough runs, spread over more than one outage episode, have been collected.

## Operating it

- First use: dispatch the workflow once from the default branch with `since` set to the start of the baseline you want (for example `2026-11-02`), as far back as logs are retained.
- A dispatch needs the workflow file on the default branch, so it cannot run from a pull request branch.
- The collector re-reads the last 14 days each day. The overlap picks up re-runs and logs that were not ready yet. A readable row is never replaced by an unreadable one.
- To change a definition, change `scripts/ci_setup_metrics.py` and its test, then backfill. Rows keep their raw fields, so the report can be recomputed under the new rule over the whole dataset.
- `scripts/ci_setup_metrics_test.py` runs in the `Shell script linting` job of `ci.yml`. It also checks that the collector's DNS and permanent-error patterns still match the wrapper script.
