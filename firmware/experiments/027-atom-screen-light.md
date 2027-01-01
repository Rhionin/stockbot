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

## Verdict
