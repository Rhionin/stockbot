# CI setup metrics

Data through 2026-12-12T03:09:19Z (earliest 2026-11-02T16:06:50Z). 3638 setup-step invocations from the `ci.yml` workflow.

This is observational evidence, not a savings estimate. Rates carry their counts; small samples are not extrapolated. Adoption, keep and revert decisions stay with a human reviewer.

## Definitions

- **Invocation**: one setup step that ran (skipped steps are not counted), keyed by run, run attempt, job and step. Earlier attempts of a re-run are separate invocations.
- **Era** comes from the step's own log header: `wrapper` runs `scripts/ci-browser-setup.sh` (emits attempt records); `direct` is the original single command. It is not inferred from dates or branch names.
- **Terminal DNS failure**: the step failed with DNS evidence in its output and no permanent-error text. `direct` rows are classified from the step output alone, using the wrapper's same DNS pattern; the baseline has no structured records, so recovery is not defined for it.
- **Recovered**: first attempt had a DNS failure and a later attempt succeeded. A first attempt that hit the attempt deadline or a transient connection failure, then recovered, is counted on its own row so the DNS recovery rate keeps its denominator.
- **Elapsed** is the step's start-to-finish time from the Actions API, so it includes the 15 s retry wait (the wrapper's per-attempt `duration_seconds` does not).
- **Not classified** (cancelled, no final record, unknown) is shown separately and excluded from rates. A missing or expired log is `unknown`, never a success or zero failures.

## Before and after adoption

`direct` is the pre-adoption baseline and `wrapper` is the candidate. Each era lists the workflow events its rows came from: wrapper rows that only come from `pull_request` runs observe an unmerged change, not adopted behavior.

### All invocations

| Metric | Value |
| --- | --- |
| Terminal DNS failures / observed invocations | 18/3629 (0.5%) |
| Recovered / invocations with an initial DNS failure | n/a (no observations) |
| Elapsed seconds, successful steps (includes retry wait): median | 9 s (n=3590) |
| Elapsed seconds: p95 | 32 s |
| Recovered after a timed-out or transient-network attempt | 0 |
| Non-DNS timeouts (attempt deadline hit, no DNS evidence, not recovered): rollout guardrail | 18 |
| Collection coverage (observed / all invocations) | 3629/3638 (99.8%) |
| Not classified: cancelled / no final record / unknown | 0 / 0 / 9 |

### Before: direct install (baseline), n=2084

| Metric | Value |
| --- | --- |
| Terminal DNS failures / observed invocations | 18/2084 (0.9%) |
| Recovered / invocations with an initial DNS failure | n/a (no retry in this era) |
| Elapsed seconds, successful steps (includes retry wait): median | 8 s (n=2065) |
| Elapsed seconds: p95 | 34 s |
| Recovered after a timed-out or transient-network attempt | 0 |
| Non-DNS timeouts (attempt deadline hit, no DNS evidence, not recovered): rollout guardrail | 0 |
| Collection coverage (observed / all invocations) | 2084/2084 (100.0%) |
| Not classified: cancelled / no final record / unknown | 0 / 0 / 0 |

First observed: 2026-11-02T16:06:50Z ([run](https://github.com/Rhionin/stockbot/actions/runs/41478066894)). Events: pull_request=2078, workflow_dispatch=6.

### After: bounded retry wrapper, n=1554

| Metric | Value |
| --- | --- |
| Terminal DNS failures / observed invocations | 0/1545 (0.0%) |
| Recovered / invocations with an initial DNS failure | n/a (no observations) |
| Elapsed seconds, successful steps (includes retry wait): median | 9 s (n=1525) |
| Elapsed seconds: p95 | 31 s |
| Recovered after a timed-out or transient-network attempt | 0 |
| Non-DNS timeouts (attempt deadline hit, no DNS evidence, not recovered): rollout guardrail | 18 |
| Collection coverage (observed / all invocations) | 1545/1554 (99.4%) |
| Not classified: cancelled / no final record / unknown | 0 / 0 / 9 |

First observed: 2026-12-03T00:25:41Z ([run](https://github.com/Rhionin/stockbot/actions/runs/47003104383)). Events: pull_request=1545, workflow_dispatch=9.

## By mode and cache path

| Era | Mode | Cache path | Invocations | Terminal DNS | Recovered | Median s | n |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| direct | poppler | n/a | 710 | 9 | 0 | 8 | 701 |
| direct | chromium | cold (cache miss) | 39 | 0 | 0 | 17 | 39 |
| direct | chromium-deps | warm (cache hit) | 1335 | 9 | 0 | 8 | 1325 |
| wrapper | poppler | n/a | 689 | 0 | 0 | 10 | 683 |
| wrapper | chromium | cold (cache miss) | 62 | 0 | 0 | 15 | 61 |
| wrapper | chromium-deps | warm (cache hit) | 803 | 0 | 0 | 8 | 781 |

## Outage episodes

Initial DNS failures starting within 60 minutes of each other are one episode: they share a cause and are not independent incidents.

| First failure | Last failure | Invocations | Workflow runs | Pull requests (as linked by GitHub) | Recovered | Terminal |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2026-11-11T14:44:50Z | 2026-11-11T16:42:38Z | 18 | 9 | 4 | 0 | 18 |

## Non-healthy invocations

Most recent 48 of 48. Every row links to its source run and job.

| Started | Outcome | Era | Mode | Event | Attempt | Source |
| --- | --- | --- | --- | --- | ---: | --- |
| 2026-12-11T23:34:29Z | failed_non_dns | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48898858731/job/150384441094) |
| 2026-12-11T21:06:10Z | failed_non_dns | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48875547607/job/150303275526) |
| 2026-12-08T20:20:41Z | unknown | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152064) |
| 2026-12-08T20:19:34Z | unknown | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152248) |
| 2026-12-08T20:19:23Z | unknown | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152186) |
| 2026-12-08T20:19:22Z | unknown | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152127) |
| 2026-12-08T20:19:09Z | unknown | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152383) |
| 2026-12-08T20:19:07Z | unknown | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152248) |
| 2026-12-08T20:19:01Z | unknown | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152127) |
| 2026-12-08T20:18:58Z | unknown | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152186) |
| 2026-12-08T20:18:49Z | unknown | wrapper | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48152220567/job/147782152383) |
| 2026-12-08T14:50:50Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/48086147157/job/147547161390) |
| 2026-12-07T18:44:36Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47893280444/job/146889049930) |
| 2026-12-07T18:41:34Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47893301061/job/146889118181) |
| 2026-12-07T18:33:14Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47891829866/job/146883947421) |
| 2026-12-07T16:52:52Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47871476455/job/146811886425) |
| 2026-12-04T06:26:38Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47281157937/job/144866870495) |
| 2026-12-04T06:14:48Z | timeout_no_dns | wrapper | chromium-deps | workflow_dispatch | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47277923627/job/144856656392) |
| 2026-12-04T06:11:38Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47277816140/job/144856458572) |
| 2026-12-04T05:56:44Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47275998350/job/144849951341) |
| 2026-12-04T05:47:44Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47275507906/job/144848900015) |
| 2026-12-04T05:44:55Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47275507906/job/144848899852) |
| 2026-12-04T05:31:00Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47274065223/job/144843515969) |
| 2026-12-04T05:28:51Z | timeout_no_dns | wrapper | chromium | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47274065223/job/144843515928) |
| 2026-12-04T03:48:08Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47261581382/job/144802120005) |
| 2026-12-04T03:47:48Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47261581382/job/144802120104) |
| 2026-12-04T03:41:38Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47260847267/job/144799671720) |
| 2026-12-03T06:59:18Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47052922828/job/144069077105) |
| 2026-12-03T06:49:38Z | timeout_no_dns | wrapper | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/47049640865/job/144066619524) |
| 2026-12-01T14:40:41Z | failed_non_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/46669923646/job/142722019948) |
| 2026-11-11T16:42:38Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43060151190/job/130660177542) |
| 2026-11-11T16:38:26Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43060151190/job/130660177383) |
| 2026-11-11T16:31:37Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43057992958/job/130652526380) |
| 2026-11-11T16:27:21Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43057598369/job/130651128285) |
| 2026-11-11T16:25:37Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43057992958/job/130652526297) |
| 2026-11-11T16:22:57Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43057598369/job/130651127758) |
| 2026-11-11T16:13:31Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43055059619/job/130642177261) |
| 2026-11-11T16:13:16Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43054857874/job/130641459285) |
| 2026-11-11T16:09:35Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43054835515/job/130641381793) |
| 2026-11-11T16:09:30Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43055059619/job/130642177913) |
| 2026-11-11T16:08:02Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43054857874/job/130641459488) |
| 2026-11-11T16:06:34Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43054835515/job/130641381570) |
| 2026-11-11T15:58:13Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43052428649/job/130632870612) |
| 2026-11-11T15:51:50Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43052428649/job/130632870881) |
| 2026-11-11T15:19:55Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43046323294/job/130611107102) |
| 2026-11-11T15:15:07Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43046323294/job/130611106977) |
| 2026-11-11T14:50:19Z | terminal_dns | direct | chromium-deps | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43041253537/job/130593332971) |
| 2026-11-11T14:44:50Z | terminal_dns | direct | poppler | pull_request | 1 | [job](https://github.com/Rhionin/stockbot/actions/runs/43041253537/job/130593333667) |
