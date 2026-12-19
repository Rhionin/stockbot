# 006: brownouts and battery charge

- Hypothesis: H-6. Brownouts happen when a low battery sags under the reader plus the radio.
- Date: written 2026-12-07, before the run
- Build (from the `boot` telemetry line): `74b4f7e71782-dirty`, the build on the stick overnight

## Prediction

After an overnight charge, switched off on a phone charger, the battery rests at 4.0 V or more.
Then:

- Ten `!reboot`s and twenty `!scan`s on bench-PC USB give no `reset_brownout`.
- Docked and hands-free for 30 minutes, the resting battery voltage shows whether this power path
  keeps it charged.

Brownouts on a full battery would refute H-6 and point at this unit: try a second StickS3.

## The one change

None to the firmware. Only the battery's charge differs from the brownouts on 2026-12-07.

## Steps

1. Owner: stick switched off overnight on a phone charger, then plugged into the bench PC.
2. `stockbot.ps1 Monitor` with `!tlm`: read the boot records for brownouts since the charge, and
   the `power:` lines for resting `vbat`.
3. `!reboot` every 20 s, ten times.
4. `!scan <test-product>` every 9 s, twenty times. These create twenty review-queue entries, so tell
   the owner.
5. Leave it docked, hands-free and logging for 30 minutes. Note `vbat` at the start, middle and end.

## Evidence

2026-12-08, `bench-exp006/run.log`, 38 minutes on bench-PC USB. The stick was switched off on a
phone charger overnight.

| Part | Brownouts | Battery, median (lowest) | USB input, lowest |
|---|---|---|---|
| Start | 0 | 4.11 V (3.85 V) | 4.69 V |
| 10 restarts | 0 | 4.11 V (3.88 V) | 4.74 V |
| 20 `!scan`s | 0 | 4.12 V (3.90 V) | 4.79 V |
| Docked, first 10 min | 0 | 4.11 V (3.79 V) | 4.64 V |
| Docked, second 10 min | 0 | 4.11 V (3.88 V) | 4.65 V |
| Docked, last 10 min | 0 | 4.10 V (3.84 V) | 4.73 V |

Read to beep was 3.3 to 3.5 s on all 20 scans. No `U173 had dropped hands-free` line.

## Real scans, same day

The owner then scanned ten products. Two scans browned out (`BOD: Brownout detector was
triggered`) with the battery shown at 92 to 100%. Both scans had been saved and were delivered after
the restart, with no beep or result on screen. The other eight were answered normally.

## Verdict

Refuted. A low battery is not needed for a brownout. The bench run above missed it because `!scan`
sends without the reader reading anything; see experiment 007.
