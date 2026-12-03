# CI setup metrics

Machine-readable dataset and report for the CI browser and Poppler setup steps.

- `invocations.jsonl`: one row per setup-step invocation, keyed by
  `run_id/run_attempt/job_id/step_number`. Rows are upserted, never deleted.
- `report.md`: the current report, regenerated from the whole dataset.

Source logs expire under the repository's Actions log retention. Rows already
collected stay here; anything that expired before collection is counted as
`unknown` in the coverage line. The report is a view; this branch's git history
is the durable record. See `docs/ci-setup-metrics.md` on the default branch.
