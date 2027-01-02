# 030: a battery percentage that tracks running time

## Question

Does a percentage taken from experiment 026's run predict the time left in the next one? This is also
experiment 026's second loaded run.

## Change

`battery.rs` used a resting-cell curve. In run 1 it fell to 63 % after one minute and sat at 0 % for
the last 11 minutes. The new curve maps the voltage seen while running to the share of that run left.

Run 1's voltages were worked back from its reported percentages. Below 3.34 V there are none: the last
39 % of the curve is a straight line down to 3.04 V, the lowest voltage in the boot record.

The base cannot report USB power, so the percentage now reads high while charging. It affects only the
screen and the heartbeat: the Atom always reports external power, so updates never check it.

## Setup

Charge to green with the switch OFF, arm `!load 100 18 <test barcode>` over USB, unplug, switch ON.

## Prediction

- 100 receipts, one boot, no brownout entry. The margin in run 1 was about a minute, and the cell then
  sat switched on and flat overnight, so ending a few scans short is possible.
- From 2 to 19 minutes the percentage is within 10 points of the share of time left.
- It reaches 0 % no more than 4 minutes before the scanner goes dark.

The curve is rejected if it misses by more than 20 points in the first 19 minutes.

## Evidence

Before the run: build `5e028594cdf5`, load armed, 4052 mV on USB (run 1 started from about 4046),
1225 receipts.

| Measure | Result |
| --- | --- |
| Receipts | 1225 before, 1325 after: 100 of 100 |
| First power-on to dark | About 30.5 minutes, 2027-01-02 04:13:20 to between 04:43:35 and 04:44:07 UTC |
| Last receipt | 04:43:34 UTC, at most about 30 s before dark |
| Boots | One (`b53-45-aa00a48a`, `reset_power_on`); the next boot followed the return to USB |
| Brownout entries, refused scans, reader errors, Wi-Fi reconnects | 0 each |
| Lowest recorded cell voltage | 2988 mV |

Percentage shown against the share of 1830 s left:

| Uptime, s | 120 | 300 | 480 | 600 | 780 | 960 | 1140 | 1260 | 1500 | 1620 | 1740 | 1800 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Shown | 95 | 84 | 75 | 69 | 60 | 51 | 43 | 38 | 27 | 22 | 7 | 0 |
| Left | 93 | 84 | 74 | 67 | 57 | 48 | 38 | 31 | 18 | 11 | 5 | 2 |

## Verdict

All three predictions held. Within 5 points for the first 19 minutes; it then read up to about 11
points high, and reached 0 % within a minute of going dark. Kept as is.

With experiment 026 this is two loaded runs of two with every scan delivered and no reset, so the A151
passes the plan's hardware gate. 100 scans in 30 minutes is its limit: the last scan beat the battery
by under a minute both times. The scans were injected, so the reader lit but decoded nothing.