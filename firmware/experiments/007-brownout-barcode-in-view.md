# 007: brownouts with a barcode in view

- Hypothesis: H-7. Brownouts need the reader reading a barcode while the stick sends.
- Date: written 2026-12-08, before the run
- Build: `74b4f7e71782-dirty`

## Prediction

With a product (not the baking powder) propped in front of the reader, `!scan`s on a full battery
brown out as real scanning does. No brownout in 15 sends refutes H-7.

If they do, resting the reader while a scan is sent stops them. That is the one change for the
second run.

## Steps

1. Owner: prop a product so the reader keeps seeing its barcode, and leave the stick alone.
2. `!scan <test-product>` every 9 s, fifteen times. Each also lets the propped product count again,
   so expect about 30 review-queue entries per run.
3. Count `reset_brownout`. If there are any, flash the reader-rest change and repeat.

## Evidence

2026-12-08, `bench-exp007/`, battery 97 to 100%, product propped.

| Run | Brownouts | Note |
|---|---|---|
| Baseline, 15 `!scan`s | 4 | Each 0.3 to 0.5 s after a cue began |
| Reader rested during sends, 15 `!scan`s | 9 | Each about 0.2 s after the reader restarted and the cue began |
| Same build, 30 `!cue`s only | 10 | The propped product was also read and sent after each restart |
| Idle, 80 s, no commands | 1 | 24 reads at 2 s intervals, 12 counted |
| Idle, repeated trigger removed | 0 | 1 read |

## Verdict

The first prediction held: a barcode in view reproduces the brownouts. The second failed: resting
the reader made them worse, and it was taken out. The runs were confounded by the repeated trigger
(F-015), so H-7 is open.
