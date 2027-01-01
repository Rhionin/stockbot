# StickS3 scanner: where we are (checkpoint 2026-12-07)

> **Parked on 2026-12-29 (F-027).** Work moved to the AtomS3 Lite; see [ATOM-HANDOFF.md](ATOM-HANDOFF.md).
> What follows is out of date. PR #871 said repeated brownouts were fixed. They were not.

Read this before a bench session. Evidence is in [FINDINGS.md](FINDINGS.md); each result there has
an experiment file. This page is the big picture: what the scanner should feel like, how far we
are, and the order of work.

## What it should feel like

1. **Docked on the shelf:** hold a product up and get a beep and the product name within about a
   second. Hold up the next product straight away. The same product counts again after a brief pull
   away. No buttons.
2. **Off the dock:** hold the scan button to scan.
3. **No scan is ever lost**, through a Wi-Fi outage, a restart or a power loss.
4. **It never restarts on its own**, and is silent when idle.
5. **Setup and erase** work for someone who has never seen it.
6. **Fleet view:** each device reports how it is doing to the server, so firmware can be judged
   across many devices, not one bench.

## Scorecard

| Goal | State | Evidence |
|---|---|---|
| 1. Docked hands-free | Works, but feels slow: over 3 s from read to beep | Manual tests 2-4; `!scan` timing |
| 2. Button scan off the dock | Works | Manual test 5 (it had failed in earlier sessions) |
| 3. No lost scans | Works, including power loss | Manual tests 7-8, F-010 |
| 4. No restarts | **Failing.** Brownouts keep happening | H-6, about 20 in use on 2026-12-07 |
| 4. Silent when idle | Passed one 2-minute listen | Manual test 1, H-2 |
| 5. Setup and erase | Not tested | Manual test 9 |
| 6. Fleet telemetry | Built on the device; the server rejects it | Server PR not started |

## Where we got lost on 2026-12-07

- **We tuned feel on a device that kept restarting.** The double scan, the repeat delay and the
  dark reader were each judged during brownouts, so none of those judgments is reliable. New rule:
  if a session logs a brownout, its feel and UX results are marked confounded and decided again
  later.
- **Five firmware changes in an hour, with no experiment file between them.** That breaks our own
  rule of one change per experiment. One of the five (resting the reader while sending) was a guess,
  and it was taken out.
- **Our tools missed the real cause.** Power was read once a second, which misses the dip that
  causes a brownout. And boot records say *that* a brownout happened, not what the battery was
  doing, so the fleet data could not have explained it either.
- **The foundation was postponed.** The server half of telemetry, which the plan said was "not
  later", has not started.

## What the evidence says now

**Update 2026-12-08:** 270 hands-free real reads (180 over HTTP, 90 over local TLS) gave no brownout
(F-016, F-017). The brownouts have not been reproduced since the reader moved to automatic mode,
except once with the deployed server (exp. 008). Next: the owner scans by hand against the bench
server while it logs. Most of the slow feel is the connection: 0.22 s read to beep over HTTP, 1.22 s
over local TLS, 3.4 s with the deployed server.

The notes below are from 2026-12-07, and their battery explanation has since been refuted (F-014).

The reader always runs from the battery, through a boost converter, even on USB (F-012). A battery
resting at about 3.65 V sags to about 3.35 V under load, which leaves the 3.3 V supply almost no
headroom (F-013). Wi-Fi then tips it over. So brownouts are probably a battery and power-path
problem. The overnight charge tests that (experiment 006).

The slow feel is mostly network: each scan opens a new encrypted connection to the server. That also
keeps the radio busy for longer, so it costs power.

## Order of work

1. **Experiment 006** (no code). The result decides the next step:
   - **Full battery, no brownouts, and the battery holds while docked:** brownouts come from low
     charge. Add a low-battery state: below a measured voltage, pause hands-free, scan by button
     only, and say so on screen.
   - **Full battery, but it drains while docked:** a decoding reader draws more than this power path
     can supply, so always-on hands-free does not work on this hardware. That is a product decision
     for the owner, for example decoding only after the stick is moved or tapped, or for a while
     after the last scan.
   - **Brownouts on a full battery:** suspect this unit. Try a second StickS3 before more firmware.
2. **Power telemetry**, replacing the bench-only `power:` log line. Each boot record gets the lowest
   battery and USB voltage. Telemetry also keeps the last reading before a reset, so a fleet can
   link brownouts to charge. Same privacy rules as now.
3. **Faster scans:** reuse the server connection. Target: beep within 1 s of the read on good
   Wi-Fi, measured by a new `scan` telemetry line that carries a time but no barcode.
4. **Decide the repeat rule with the owner**, only after 1 to 3. The current rule (count again after
   1 s out of view) felt slow, but slow scans and restarts confounded that judgment.
5. **Manual test 9** (erase and set up).
6. **Server telemetry PR:** storage, ingestion, operator query and privacy tests. Go is available
   through Docker, and since 2026-12-08 the stick sends to a [bench server](bench/README.md).
7. **Update PR #871** with the changes kept from 2026-12-07. Correct its claim that brownouts are
   fixed.

## Uncommitted changes from 2026-12-07

| Change | Keep? | Why |
|---|---|---|
| Reader starts only once Wi-Fi has joined | Keep | Ten restarts, no brownout. Weak evidence, low cost |
| Duplicate wait starts at the beep, not the read | Keep | A real timing gap, locked by a test |
| Reader trigger repeated every 2 s | Removed 2026-12-08 | It caused double beeps and repeat counts (F-015) |
| Repeat rule: 1 s out of view, an item left in view counts once | Owner decides | Felt slow, but judged during brownouts |
| `power:` line every second | Replace (step 2) | Bench only and noisy. It belongs in telemetry |
