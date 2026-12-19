# 016: brownouts with the reader unpowered

- Hypothesis: H-12 in `../FINDINGS.md`. The reader's standing draw is what leaves the battery unable to
  carry the radio.
- Date: written 2026-12-08, before the run
- Build: experiment 014's, plus the `!trial` bench command
- Server: local TLS

## Why this experiment

Research before the run (F-023 to F-025) found no vendor setting we skip, and a power design in
which the reader's boost and the ESP32's buck share one 250 mAh cell. This is the cheapest
experiment that separates "the reader's load tips it over" from "the stick cannot carry Wi-Fi on
battery at all".

## Prediction

On battery, each boot joins Wi-Fi, sends one test scan at 8 s and restarts at 15 s. Boots alternate:
reader powered, reader unpowered. Over about 10 minutes (about 20 boots each):

- **The reader's draw matters:** the powered boots brown out 3 or more times, and the unpowered ones at
  a third of that rate or less.
- **The stick alone cannot cope:** the unpowered boots brown out at two thirds of the powered rate or
  more.
- **Inconclusive:** fewer than 3 brownouts with the reader powered. Then a join and a send do not
  reproduce what scanning by hand does.

## The one change

The 5 V output that feeds the reader, between alternate boots.

## Steps

1. Owner: charge the stick first (switched off, on a charger).
2. `!trial on` on USB. Owner unplugs for 10 minutes, touching nothing, then plugs back in.
3. `!tlm` prints the tally; `!trial off`.

## Not covered

A reader that is decoding, and the button. Experiment 014 found brownouts happen without decoding.

## Evidence

Run 1, 2026-12-08, battery 3.94 V after the run, nothing touched, about 10 minutes.
`TLM {"t":"readerTrial","poweredBoots":12,"poweredBrownouts":2,"unpoweredBoots":12,"unpoweredBrownouts":0}`

Run 2, same day, about 40 minutes unplugged, nothing touched. The tally carries on from run 1.
`TLM {"t":"readerTrial","poweredBoots":94,"poweredBrownouts":52,"unpoweredBoots":93,"unpoweredBrownouts":0}`
Battery 3.69 V afterwards (run 1: 3.94 V), so the unpowered boots ran on the weaker battery too.

## Verdict

**Confirmed: the reader's power is what the stick cannot carry on battery.** 52 of 94 against 0 of 93
is far past the "3 or more, and a third of that rate or less" line written beforehand. The
"stick alone cannot cope" outcome is refuted: with the reader off, the same stick joined Wi-Fi and
sent 93 times without one brownout, on a lower battery. Brownouts got far more common as the
battery fell (run 1: 2 of 12), which fits a supply that sags under load.

Limits: the reader was powered from boot in the powered arm, so a start-up surge and a standing
draw are not told apart. The unpowered arm also had the reader's boost on for the first moments
of each boot before it was switched off. The brownout record is capped at 32 entries and holds no
phase breakdown for this run. Nothing here says the reader works when switched on later (it must
start up and settle first), so that is the next question.

Run 1 (the first 10 minutes) was **inconclusive** by the rule above: fewer than 3 brownouts with the reader powered. The
direction (2 against 0) fits the reader's load mattering, but 2 events cannot be told from chance.
Brownouts were also much rarer here (2 in 24 boots) than in sessions with the owner scanning, so
a join and a send at rest reproduce only a little of the problem. Next: a longer unattended run
(about 40 minutes, around 100 boots) with the trial left on.
