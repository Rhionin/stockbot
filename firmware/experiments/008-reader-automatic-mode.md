# 008: the reader's automatic mode

- Hypothesis: in automatic trigger mode the U173 reads a code once when it comes into view, keeps
  reading new codes without being told to, and does not re-read one that stays there.
- Date: written 2026-12-08, before the run
- Build: `74b4f7e71782-dirty` plus the change below
- Attempts: replaces the idea behind R-2 and R-5. Automatic mode has not been tried before.

## Background

In manual mode the reader reads once per trigger (H-5). Sending the trigger once left it dark after a
scan (R-2, R-6). Repeating it every 2 s re-read whatever was in view (R-5, F-015).

## The one change

While the firmware wants hands-free or button reading, the reader is put in automatic mode. Otherwise
it is in manual mode with the trigger off, as before.

## Prediction

With one product propped for 90 s: one read, or two if the shake guard cycles the reader. Reads that
keep coming at a steady interval refute the "not re-read" part, and the old build goes back on.

Then, with the owner: a second product is read without any button, and so is a third.

## Steps

1. Owner props a product (not the baking powder).
2. Flash, then `stockbot.ps1 Monitor` for 90 s. Count `scanner: read at` lines.
3. If reads repeat, flash the previous build at once, to stop the queue filling.

## Evidence

2026-12-08, `bench-exp008/auto.log`, 90 s, product propped.

- First boot: one read at 7.1 s. A brownout followed 0.4 s later, during the send, before any cue.
- Second boot, about 75 s with the same product in view: no read. The scan saved before the
  brownout was delivered.

Then `swap.log`: the owner took the product away and showed two others. Both read, 7 s apart, with
no button and no repeats. Two more brownouts followed. The owner saw the reader's light stay off
until each scan had been sent, about 3.4 s (N-1). That fits the firmware not reading the reader's
result while a send blocks the loop. Not yet tested.

## Verdict

Confirmed: in automatic mode the reader reads each new product once, and does not re-read one left
in view. Brownouts are unchanged. The wait between scans is now the send time.
