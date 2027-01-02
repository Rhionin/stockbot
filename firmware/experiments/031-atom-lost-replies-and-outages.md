# 031: lost replies and outages mid-burst on the Atom

## Question

If a scan reaches the server but the reply does not, or the connection drops partway through a burst,
is every scan still counted exactly once?

## Setup

Build `5e028594cdf5` on USB, base switch OFF, bench server behind its TLS proxy. Scans are injected over
USB with `!scan`, 2 s apart. The proxy drops a reply only after the server has accepted the scan
(`bench/README.md`, "Cutting off replies").

Counted before and after each part: receipts, and the sum of the units in the review queue. A scan
counted twice raises the units, or the receipts if the scanner gave it a new ID.

## Prediction

| Part | Fault | Receipts and units |
| --- | --- | --- |
| A | First reply of each of 20 scans dropped | +20 and +20; 20 cuts |
| B | First two replies of each of 10 scans dropped, which defeats the immediate retry | +10 and +10; 20 cuts |
| C | Proxy stopped for about 15 s during a 20-scan burst | +20 and +20 |
| D | Wi-Fi off for about 15 s during a 20-scan burst | +20 and +20 |

No restarts, and the queue is empty at the end of each part. Any other count is a failure.

## Evidence

2027-01-02, one boot (`6f248000`) throughout.

| Part | Receipts | Units | Replies cut | Most waiting | Failed requests | Waiting at the end |
| --- | --- | --- | --- | --- | --- | --- |
| A | 1326 to 1346 | 1326 to 1346 | 20 | 1 | 0 | 0 |
| B | 1346 to 1356 | 1346 to 1356 | 20 | 5 | 10 | 0 |
| C | 1356 to 1376 | 1356 to 1376 | none; proxy stopped for 14 s | 8 | 1 | 0 |
| D | 1376 to 1396 | 1376 to 1396 | none; Wi-Fi down for 19 s | 10 | 1 | 0 |

The server received 40 posts for the 20 scans of part A and 30 for the 10 of part B, so the repeats did
reach it.

A first attempt at A and B was invalid. It injected one barcode repeatedly, and the scanner took only
the first, because a repeat of the same product needs a fresh press. Its one scan lost its reply and
was counted once. The runs above alternate two products.

## Verdict

All four predictions held: 70 scans, each counted once, none lost. Not covered: power lost with scans
waiting, a server that is slow and does not close the connection, and real reads.