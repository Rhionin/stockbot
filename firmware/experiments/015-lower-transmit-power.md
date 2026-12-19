# 015: lower Wi-Fi transmit power

- Hypothesis: H-11 in `../FINDINGS.md`. The radio's transmit peaks are what the battery cannot carry.
- Date: written 2026-12-08, before the run
- Build: experiment 014's, with the station's transmit power capped at 5 dBm
- Server: local TLS

## Prediction

The owner scans unplugged and muted, as in experiment 014. Brownouts per received scan have been 0.63
(experiment 011), 1.25 (013) and 1.0 (014).

- **Helps:** 0.3 or less.
- **Does not help:** 0.7 or more.
- In between: run again.

## The one change

The transmit cap in station mode goes from 11 dBm to 5 dBm, set after the radio starts and before it
joins. The build setting stays at 11 dBm, so start-up before that is unchanged.

## Not covered

Range. The bench signal is very strong. Before this is kept, it needs a check at the farthest place
the scanner will live.

## Evidence

2026-12-08, `bench-exp015/`. The driver reported 5 dBm; signal -18 to -20 dBm. In the unplugged
session: 12 brownouts (boots 493 to 504) and only 2 scans received, so 6 brownouts per scan. The
stick was in a restart loop for most of it: of the 11 recorded, 8 interrupted the Wi-Fi join, 1 a
request, 2 neither.

## Verdict

Does not help (F-022). The change was taken out. Whether it made things worse is not shown: the
battery was lower than in earlier runs (3.73 to 3.80 V at the brownouts, 58% reported afterwards),
and a restart loop yields few scans. Charge fully before the next battery comparison.
