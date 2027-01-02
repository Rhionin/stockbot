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
1225 receipts. Not run yet.

## Verdict
