# 004: brownouts and the 5 V output

- Hypothesis: the brownouts come from the load on the 5 V output that powers the U173
- Date: 2026-12-07
- Build (from the `boot` telemetry line): `c58b8dc40ee2`, test build `c58b8dc40ee2-dirty`

## Prediction

With the 5 V output off, repeated restarts produce no brownout. Brownouts at a similar rate would
refute it.

## The one change

Test build only, never committed: power setup switches the 5 V output off.

## Steps

`stockbot.ps1 Monitor` sending `!reboot` every 15 s, 12 times, on each build. USB powered from the
bench PC. No person needed.

## Evidence

| Build | Boots | Brownouts |
|---|---|---|
| 5 V on (`brownout-baseline.log`) | 17 | 7 |
| 5 V off (`boost-off.log`) | 13 | 0 |

Of the seven, four fired while joining Wi-Fi and three within 100 ms of `!reboot`. The battery
reading swung between 13% and 89% with the output on and held at 55 to 56% with it off.

## Verdict

Confirmed as the load that tips it over. The reader needs the output, so this is not a fix (see
005).
