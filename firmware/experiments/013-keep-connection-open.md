# 013: one connection kept open

- Hypothesis: H-10 in `../FINDINGS.md`. Setting up a new encrypted connection for every scan is a
  large part of both the wait and the brownouts.
- Date: written 2026-12-08, before the run
- Build: experiment 012's, plus reusing the connection for scans and heartbeats
- Server: local TLS

## Prediction

**Plugged in, hands-free load** (no person needed):

- Read to beep falls from 1.22 s (median, experiment 010) to 0.4 s or less.
- New connections are rare: no more than one per restart of the proxy, plus the first.
- When the proxy is restarted mid-run, the next scan reconnects and arrives. Nothing is lost.

**On battery, the owner scanning as in experiment 011** (10 brownouts):

- **Helps:** 3 brownouts or fewer for a similar session.
- **Does not help:** 7 or more.
- In between: run again.

## The one change

The HTTP client keeps its connection between scans and heartbeats. A failed reused connection is
replaced and the request sent once more; the server already ignores a repeated scan id.

## Steps

1. `!reread 8` for 6 minutes. Restart the TLS proxy halfway.
2. `!reread 0`. Count new connections, reads, receipts and read-to-beep times.
3. Owner: unplug, scan for a few minutes as before, plug back in.

## Evidence

Plugged in, 2026-12-08, `bench-exp013/run.log`: 45 reads, 45 receipts with 45 distinct scan ids, no
failed requests, 0 brownouts.

- Read to beep over the kept connection: median 0.19 s, 9 in 10 within 0.32 s, worst 1.48 s. The one
  scan that opened a connection took 1.28 s.
- 2 new connections: the first, and one right after the proxy restart at 21:21:29.

The owner then scanned unplugged, as in experiment 011, with cues on: **15 brownouts** in a row
(boots 454 to 468), against 10 before. 12 scans were received, with no gap in any boot's numbering.
Several boots recorded no scan at all.

## Verdict

The plugged-in predictions held (F-019). **Keeping the connection open does not help the brownouts**
(F-020). It could do little: when nearly every scan is followed by a restart, nearly every scan opens a
new connection anyway.
