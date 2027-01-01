# 029: the reader's idle sleep

## Question

Does the reader engine's idle sleep cut the idle draw, and does the button still read afterwards?

## Setup

Same meter, base and build as experiment 028, reader plugged back in. The owner scans the guide's
"enable idle sleep" code (21614301) with the reader itself. The setting stays in the reader.
"Disable" (21614300) undoes it. Then: one real barcode read after at least a minute idle, and the
meter's totals over 10 minutes without touching the button.

## Prediction

The idle average drops from 1447 mW to under 1000 mW, and a held button still reads, possibly after
a short delay. Falsified if the average stays above 1300 mW (the code was not taken, or the engine is
not the one the guide covers) or if the button no longer reads.

## Evidence

## Verdict
