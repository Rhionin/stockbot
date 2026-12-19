# 010: brownouts over local HTTPS

- Hypothesis: H-8 in `../FINDINGS.md`. Setting up an encrypted connection for every scan is what tips
  the supply into a brownout.
- Date: written 2026-12-08, before the run
- Build: experiment 009's, plus a bench certificate (`STOCKBOT_BENCH_CA`)
- Server: the [bench server](../bench/README.md) behind its TLS proxy, on the local network

## Prediction

The load of experiment 009 with cues on:

- **Encryption matters:** 3 or more brownouts in 90 reads (12 minutes).
- **Encryption alone is not enough:** none. Then the causes left are the longer wait on a distant
  server, the owner handling the stick, or something this load does not do.
- **Inconclusive:** 1 or 2. Run longer.

## The one change

The server address goes from `http://` to `https://`. The certificate setting exists only to allow
that.

## Steps

1. Start the proxy and point the stick at it (`../bench/README.md`).
2. `!mute off`, `!reread 8`, log for 12 minutes, then `!reread 0`.
3. Count reads, server receipts and brownouts.

## Evidence

2026-12-08, `bench-exp010/run.log`. 90 reads in 12 minutes, 90 server receipts, **0 brownouts**, no
failed requests. Read to beep: median 1.22 s, 9 in 10 within 1.32 s, worst 2.29 s. Battery: median
4.07 V, lowest 3.88 V.

## Verdict

Encryption alone is not enough to cause a brownout (H-8 refuted, F-017). It does cost about 1 s per
scan over plain HTTP on the same network.

Not covered: a person holding products up and handling the stick, the deployed server's longer wait
and its public certificate chain, and a reader that has to search for a barcode instead of reading one
that is already in view.
