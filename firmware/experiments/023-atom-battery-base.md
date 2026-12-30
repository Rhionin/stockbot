# 023: AtomS3 Lite with reader and LCD on the Atomic Battery Base

- Hypothesis: H-14 in `../FINDINGS.md`. The A151 Atomic Battery Base (3.7 V 200 mAh, 5 V output rated
  300 mA) can run the Atom, the U173 reader and the LCD for a grocery-sized session without
  brownouts.
- Date: written 2026-12-29, before the run
- Build: `ae2f8780b02b`, the Atom LCD build from experiment 022 (reported by the device)
- Server: local TLS (`stockbot-bench:atom-offline`, the patched image), restarted today with
  `docker start`; the Atom re-paired on its own and drained nothing (queue 0).
- Module: the A151 under the Atom (confirmed by the owner, 2026-12-29). Charge it with the switch
  OFF and USB connected, then unplug USB and switch ON. M5Stack says charging and boosting cannot
  happen together, so the move to battery is a cold start and the boot id changes once.

## Baseline (server, 2026-12-30 00:44 UTC)

1002 receipts. Latest device row: boot `b23-34-15baff43`, uptime 119 s, queue 0, last seen
00:43:44 UTC. Atom firmware shows `state=Paired waiting=0`.

## The one change

Power source: PC USB, then the battery base alone. Nothing else changes, and nothing is in front of
the reader.

## Prediction

Estimated draw at 5 V: the reader about 120 mA idle (a sibling M5 scanner measures 117 mA, no U173
figure exists), Wi-Fi and the Atom about 80 mA, the LCD about 20 mA. That is 200 to 300 mA, at the
base's rating. Usable energy is about 0.63 Wh (85% of 0.74 Wh), so 25 to 40 minutes.

- **Runs until the cell is empty:** one new boot id from the cold start, then the same one, with the
  last heartbeat 20 to 45 minutes after the start and its uptime matching. No `reset_brownout`
  diagnostics.
- **Brownout loop:** 3 or more new boot ids, or `reset_brownout` diagnostics, in the first 10
  minutes. That means the base cannot carry this load even fresh.
- **Dies early without restarting:** last heartbeat under 10 minutes after the start and no
  restarts. That means the cell or the output switch cuts out under load.

## Steps

1. Owner: charge until the LED is green, unplug USB, set the switch ON, leave the Atom untouched.
   Do not connect USB while the switch is ON.
2. I read the server's `devices` row (boot id, uptime, last seen) and `device_diagnostics` codes.
3. Owner: when it goes dark, plug the PC cable back in and charge the base; I read `!tlm`.

## Not covered

A product in view (repeated reads and sends), the LCD kept lit by scans, and a charging cable
attached while running. Experiment 019 found the StickS3 browning out on PC USB with the reader on;
this Atom has run 8.6 hours on PC USB without a reset, so this run tests the supply, not the reader.

## Evidence

Owner charged the base to full, unplugged USB and switched it ON, with nothing in front of the
reader. UTC times, 2026-12-30. Heartbeats from the bench server, pings from the bench PC every 15 s.

```text
~03:54:00  cold start: boot b24-34-3f2e9700 (uptime 59 s at the first heartbeat)
03:55:01   diagnostics b24: reset_power_on, scanner_i2c (both uptime 0)
04:25:00   last server write: same boot, uptime 1860 s, queued 0, dropped 0
04:25:03   last ping reply; none in the following 6 minutes
```

## Verdict

**Confirmed for an idle scanner: it ran about 31 minutes on one boot.** No restart and no brownout
code. Within the predicted 20 to 45 minutes.

Limits:

- **Idle only.** This build reads in manual mode, so the reader was not decoding, and no scans were
  sent. A session with scanning should draw more and be shorter.
- One run. The cell's age and temperature were not varied.
- A run that ends with power gone leaves no reset record, so an empty cell and the base cutting out
  under load look the same. No restart was seen either way.
- About 1.2 W on average, if 85% of the 0.74 Wh nominal is usable. That figure is assumed, not
  measured.

The 30-minute grocery session has no margin. `scanner_i2c` at 0 s appeared again on this power-on,
which is the baseline for H-15.
