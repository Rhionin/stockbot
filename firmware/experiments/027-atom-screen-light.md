# 027: what the screen backlight draws on the Atom

## Question

How much of the Atom's 285 mA idle draw (experiment 026) is the U120 backlight?

## Setup

Bench server, inline meter on USB, base switch OFF and showing green. The scanner sits idle. Over
USB, set `!light 255`, `!light 51` and `!light 0` in turn and read the live current at each; then
`!light auto`. Only the backlight changes. The screen still draws its content.

## Prediction

255 reads as before (about 0.28 to 0.30 A). 0 saves 15 to 40 mA. A saving under 15 mA means idle
dimming is not worth building for battery life, and the next candidate is measured instead.

## Evidence

Build `23e8894822bb`, 2026-12-31, base green. Averages are differences of the meter's running totals.

| Backlight | Interval | Energy, charge | Average |
| --- | --- | --- | --- |
| 255 (experiment 026) | 10 h 26 min | 15120 mWh, 2983 mAh | 1447 mW, 285 mA |
| 0 | 11 min | 254 mWh, 50 mAh | 1385 mW, 273 mA |

Live readings at 0 were 0.28 A, 1.40 to 1.49 W. Only 0 was measured, not 51, and the lit figure is
from the long run rather than an adjacent interval of equal length.

## Verdict

The backlight costs about 60 mW (12 mA), roughly 4 % of the idle draw: under the 15 mA set
beforehand, and the prediction of 15 to 40 mA was wrong. Idle dimming would add about a minute of
battery life and is not worth building for that. The next candidate is the reader's idle draw.
