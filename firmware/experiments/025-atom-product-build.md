# 025: One AtomS3 build behaves like the tested bench prototype

- Hypothesis: the `atoms3lite_u173_bench` target alone now does what the separate direct-LCD build did
  in experiments 021 and 022, and H-15 in `../FINDINGS.md`.
- Date: written 2026-12-29, before the run
- Build: not yet flashed. It waits for the battery baseline in experiment 023.

## The one change

`atom_direct` no longer changes behaviour. The bench address only says where to connect. Also: a
press that starts while running only scans, Wi-Fi setup and factory reset need the button held from
power-on, and the reader gets 3 s to start before a failure counts.

## Prediction

- 60 serial scans at one a second: 60 distinct receipts, p95 under 2 s (021 measured 0.5 to 0.6 s).
- 60 offline scans, restart, reconnect: all 60 delivered once (022).
- Five power cycles: no `scanner_i2c` at 0 s (H-15). One or more means refuted.
- A 15 s hold while running: scans only, with no setup screen and no reset.

## Evidence

## Verdict
