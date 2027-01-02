# 026: the Atom on its battery base with scans

## Question

Does the base carry a grocery session: 100 scans in 30 minutes, with nobody present?

## Setup

Build `2ca4a83768fc`, bench server. Charge to green with the switch OFF. Arm over USB with
`!load 100 18 <test barcode>`, then unplug and switch ON. The load starts 30 s after that power-on:
every 18 s it holds the trigger for 2 s and injects one scan. It runs once; a restart ends it.

Recorded: server receipts, the heartbeat's battery percentage once a minute, and the boot record's
lowest millivolts after plugging back in.

Injected scans light the reader as a real hold does but do not decode anything.

## Prediction

100 receipts, one boot, no brownout code. F-028 gave about 31 minutes idle, so the margin is small and
the run may end before scan 100. Falsified as a viable pack if it restarts or dies before 30 minutes
in both of two runs.

## Before the run

Over USB, 2026-12-30, about 40 minutes after the run of experiment 023 ended:

| Check | Result |
| --- | --- |
| Battery reading | 3.58 to 3.60 V (12 to 14 %), slowly rising. Not compared with a meter |
| Heartbeat | Server stored a battery percentage of 14 |
| Arm, software restart, cancel | Armed, did not start on the restart, cancelled |
| Old boot records | Still load, with 0 for the voltage |

A load starting on a power-on has not been seen on the device yet.

## Evidence

### Draw on USB, 2026-12-30 to 31 (not the loaded run)

An inline USB-C meter (KWS-2301C) between the cable and the Atom, switch OFF, same build. The base
showed green for nearly all of it, so the figures are the scanner's own draw with little or no
charging in them.

| Reading | Value |
| --- | --- |
| Total over 10 h 26 min powered | 2983 mAh, 15120 mWh |
| Average | 285 mA, 1.45 W at 5.07 V |
| Live while blue or green, idle or just after a hold | 0.28 to 0.30 A |
| Highest seen live during a button hold | 0.33 A |

The time was almost all idle: a few button holds and one real scan. The meter shows no peak value
and updates slowly, so short spikes are not measured.

The base is rated for 300 mA out, so idle sits at about 95 % of it and a held trigger at about 110 %.
200 mAh at 3.7 V and an assumed 85 % boost efficiency gives about 26 minutes at 1.45 W; F-028
measured about 31. The prediction above is likely to fail on energy alone: 30 minutes leaves no
margin.

### Loaded run 1, 2027-01-01, build `23e8894822bb`

Started at a reported 90 % on USB, then base switch ON. Times from the bench server and a 15 s ping.

| Measure | Result |
| --- | --- |
| Receipts | 1125 before, 1225 after: 100 of 100 |
| First and last receipt | 07:02:59 and 07:32:40 UTC |
| Boots seen by the server | One (`b48`), uptime 1860 s at its last heartbeat |
| Last ping reply | 07:33:29 UTC, about 31 minutes after power-on |
| Queued or dropped at the last heartbeat | 0 and 0 |

Reported battery percentage by uptime: 63 at 1 min, 34 at 5, 12 at 10, 4 at 14, 0 from 20 minutes on.
It ran about 11 more minutes at 0 %, so the percentage curve is wrong under load.

The device's own record, read over USB the next day:

| Field | Value |
| --- | --- |
| Boots between power-on and going dark | One (`b48-45-8433b305`, `reset_power_on`); the next boot, `b49`, is another `reset_power_on` |
| Brownout entries | None |
| Last saved uptime | 1800 s, with 99 scans accepted and 0 refused; the server received the 100th after that |
| Reader I2C errors, Wi-Fi reconnects | 0 and 0 |
| Lowest recorded cell voltage | 3038 mV |

The base was found the next morning still switched ON with every light out, so the battery most likely
ran flat. It stayed switched on overnight. Back on USB with the switch OFF, it read 3460 mV at 19 s of
uptime.

## Verdict

Run 1 finished the load, against the estimate above that it would fail on energy, with about a minute
to spare. The repeat, recorded in experiment 030, also delivered 100 of 100 on one boot. The base is
accepted for the prototype, with 30 minutes of scanning as its limit.
