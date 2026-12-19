# 012: the bench load on battery

- Hypothesis: H-9 in `../FINDINGS.md`. Running from the battery alone is what lets scanning brown out.
- Date: written 2026-12-08, before the run
- Build: experiment 010's, with the bench load also running off external power
- Server: local TLS, as in experiment 010

## Prediction

The load of experiment 010, unplugged and left still in front of a barcode:

- **Battery matters:** 3 or more brownouts in 10 minutes.
- **Battery alone is not enough:** none. Then handling the stick or holding the button is part of it.
- **Inconclusive:** 1 or 2.

## The one change

Experiment 010 was on PC USB. This is unplugged.

## Steps

1. `!reread 8` while still plugged in; the setting stays through the unplug.
2. Owner: unplug without moving the stick away from the barcode. Plug back in after 10 minutes.
3. Count scans from the server's receipts and restarts from the boot id's sequence number and the
   uploaded reasons.
4. `!reread 0`.

## Evidence

2026-12-08, `bench-exp012/`. The run was cut short and did not follow the steps.

- With the barcode moved away, still plugged in, the reader found another ignored code every 8 s. The
  stick showed the stand-in product and the result screen never cleared.
- 1 brownout, right after a scan was recorded; the scan arrived after the restart. When the cable came
  out relative to it is not known.
- The owner then heard the reader read about twice a second, unplugged. The stick counted about one
  scan per 8 s, so it ignored the rest as repeats. Unplugged there is no log to say why.
- The owner plugged back in after about a dozen reads.

## Verdict

Invalid: too short, and the barcode in view changed. H-9 stays open. The stand-in product makes this
load confusing for anyone near the stick; run it only when nobody is using it.
