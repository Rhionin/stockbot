# 028: what the U173 reader draws when idle

## Question

Experiment 027 left the reader as the next suspect. How much of the idle draw is it?

## Setup

Same meter and base (green, switch OFF), build `23e8894822bb`, screen lit. Reader unplugged with
power off, scanner idle.

No number was predicted before this run.

## Evidence

2026-12-31, differences of the meter's running totals.

| Reader | Interval | Energy, charge | Average |
| --- | --- | --- | --- |
| Plugged in (experiment 026) | 10 h 26 min | 15120 mWh, 2983 mAh | 1447 mW, 285 mA |
| Unplugged | 9 min | 105 mWh, 20 mAh | 694 mW, 132 mA |

Live readings unplugged were 0.12 to 0.13 A.

## Verdict

The idle reader draws about 0.75 W (150 mA), a little over half of the total. At an assumed 85 %
boost efficiency, 200 mAh would last about 55 minutes without that draw against about 26 with it.
That is an upper bound: a reader has to be powered, or woken, to read.

## Vendor figures

M5Stack links an "M14" engine guide and a "ZBarcode" scanner user guide from the
[Unit QRCode page](https://docs.m5stack.com/en/unit/Unit-QRCode). The M14 guide gives 30 mA standby,
180 mA working and 240 mA maximum at 5 V. The user guide (V2022.03.17, PDF pages 57 and 58) describes
an idle sleep set by scanning a setup code, off by default, woken by a trigger or a serial command.
The unit's I2C registers document no sleep or power control. Experiment 029 tries the setup code.
