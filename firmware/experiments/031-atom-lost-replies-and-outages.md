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

Not run yet.

## Verdict
