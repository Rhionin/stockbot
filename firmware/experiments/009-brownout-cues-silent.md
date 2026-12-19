# 009: brownouts with the cues silent

- Hypothesis: H-7 in `../FINDINGS.md`. The stick's own cue (amplifier powering up) tips a busy supply
  into a brownout.
- Date: written 2026-12-08, before the run
- Build: `74b4f7e71782-dirty` with the `!reread` and `!mute` bench commands
- Server: the [bench server](../bench/README.md), plain HTTP. Results do not carry over to an
  encrypted server unchecked.

## Prediction

The same hands-free load, with and without cues:

- **Cue is a main trigger:** the muted runs brown out at most half as often per read as the runs with
  cues.
- **Refuted:** the muted rate is three quarters of the rate with cues, or more.
- **Inconclusive:** fewer than 3 brownouts across the runs with cues. Then this load or this server
  does not reproduce the fault, and neither can judge the cue.

## The one change

`!mute on` against `!mute off`. Everything else is the same.

## Steps

No person is needed beyond a product propped in front of the reader.

1. `!reread 8`: every 8 s the reader is stopped for 0.5 s, so it reads the propped product again.
   Each read is a real one, with the reader's light and beep and a send to the server. The setting is
   kept in flash, so it survives a brownout.
2. Four runs of 6 minutes in the order cues, muted, cues, muted.
3. Per run, count `scanner: read` lines and brownouts (`reset_brownout` boot records).
4. `!reread 0` and `!mute off`.

## Evidence

2026-12-08, `bench-exp009/run.log`, 25 minutes. The code in view was not a retail barcode, so the
build sent the test product for each ignored read (added before the run).

| Run | Cues | Reads | Brownouts |
|---|---|---|---|
| 1 | on | 45 | 0 |
| 2 | muted | 45 | 0 |
| 3 | on | 45 | 0 |
| 4 | muted | 45 | 0 |

The server holds a receipt for every read. Read to beep: median 0.22 s, 9 in 10 within 0.32 s.
Battery: median 4.07 V, lowest 3.80 V.

## Verdict

Inconclusive, as defined above: this load on the plain HTTP server does not brown out, so it cannot
judge the cue. It produced F-016. Next: the same load with only the transport changed (experiment
010).
