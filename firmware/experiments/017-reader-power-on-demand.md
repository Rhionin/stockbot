# 017: reader powered only while scanning

- Hypothesis: H-13 in `../FINDINGS.md`. If the reader's 5 V output is on only while a scan is
  wanted, the stick can scan on battery without brownouts (F-026), and the reader still starts in
  time to read.
- Date: written 2026-12-09, before the run
- Build: experiment 016's, plus reader power on demand and the bench command `!press`
- Server: local TLS

## The one change

The reader's 5 V output follows the trigger: on when decoding is wanted (button held, or on
external power), off 1 s after it is no longer wanted. The reader is set up again after each
power-on, retrying every 100 ms for up to 3 s.

## Setup

Stick unplugged, nothing touched, a product propped in front of the reader, muted. `!press 6 40`
simulates holding the front button for 6 s out of every 40 s, so about 60 presses in 40 minutes.
Each press should read the product once and send one scan.

## Prediction

Experiment 016 gave brownouts in more than half of boots with the reader always powered.

- **It works:** at most 3 brownouts in the session, and at least 54 delivered scans (90% of the
  presses, counted from the server's receipts).
- **The power-on surge is the cause:** 10 or more brownouts, nearly all noted with the reader's
  supply on, at the start of a press or during the send that follows.
- **The reader does not wake in time:** fewer than 54 scans with few brownouts. The log then shows
  how long the reader took to answer after power-on.

## Steps

1. `!press 6 40` on USB; check on USB that a press powers the reader, reads and powers it down.
2. Owner: unplug, prop the product, leave 40 minutes.
3. Read `!tlm` and the server's receipts.
4. `!press off`.

## Not covered

Real handling by a person, and the time from pressing to the first read (checked on USB, and from
the log's power-on to read gap).

## Evidence

First build, checked on PC USB (before any battery run): a loop of brownouts, one every 8 s. The
reader's output was switched on 0.4 s after Wi-Fi joined, in the same millisecond the first request
opened a connection, and the brownout detector fired at once (`usb.log`, 19:03). Plugged into a PC
the stick had never browned out with the reader on from boot (0 in 315 reads). So **switching the
reader on while Wi-Fi is transmitting browns the stick out even on USB**: a start-up surge, not
only a standing draw. Two changes followed, as part of this build:

- on external power the reader stays on, as before; only battery is gated
- switching on waits while a request is in flight

Second build, on USB for 60 s: no brownouts, reader answered at once.

## Verdict
