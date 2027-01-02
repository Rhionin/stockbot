# StickS3 attempts log

Every change tried on the StickS3 firmware, kept or not, grouped by the part of the device it
touches. [FINDINGS.md](FINDINGS.md) says what is known. This file says what was tried, so the same
idea is not tried twice by accident.

**No version of this firmware, C++ or Rust, has ever fully worked.** An older design is only another
attempt. It is not a reference to return to.

## Rules

- **Before changing a part, read its section here.** A change that undoes, repeats or contradicts
  a row must name that row in its own row and its commit message.
- **Add a row when a build goes on the stick**, not when it is committed. Reverted and abandoned
  attempts get rows too.
- **"Result" quotes evidence:** a log, telemetry, an experiment file or the owner's report, with
  the date. "Seemed better" is not a result.
- **A result from a session that also had brownouts or another open bug is marked confounded.**
  It does not settle anything.
- **Status** is one of: *kept*, *kept, unproven*, *reverted*, *removed*, *undecided*.

## Notes and docs

| Date | Slip | Fix |
|---|---|---|
| 2026-12-08 | An edit that added H-7 deleted H-5 and H-6 from FINDINGS.md | Restored the same day. Check the diff of the findings file after each edit |

## On the stick now

Not recorded. Later experiments (018, 019) flashed diagnostic images, and the StickS3 is parked
(F-027). The rows below are the history up to 2026-12-09.

## AtomS3 Lite

On the device now: build `5e028594cdf5` with a bench address.

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| AT-1 | 2026-12-30 | `8f765424` | The bench prototype's behaviour (manual trigger, fresh press, background uploads, delayed progress screen, NVS queue) is the only Atom build. Differs from R-8, which stays for the StickS3 | What was tested was not what would ship | 60 of 60 live at p95 520 ms; 60 saved, restarted and replayed (exp. 025) | Kept. One real read delivered |
| AT-2 | 2026-12-30 | `8f765424` | Wi-Fi setup and reset only from a button held at power-on | A 10 s scanning hold was a factory reset | Owner: a 15 s hold did nothing but scan (exp. 025). The power-on gestures are host-tested only | Kept |
| AT-3 | 2026-12-30 | `8f765424` | 3 s start-up grace for the reader | `scanner_i2c` at every power-on | No fault on four power cycles (F-029) | Kept, confirmed |
| AT-4 | 2026-12-30 | `2ca4a837` | Battery voltage from GPIO8; unattended `!load` for the next power-on | Battery runs had no curve and no scans | Reads 3.6 V on USB; arm and cancel work; 100 of 100 in both loaded runs (exps. 026, 030) | Kept |
| AT-5 | 2026-12-31 | `23e88948` | Bench `!light` holds the screen backlight at a level | To measure the backlight's share of the draw | Off saves about 12 mA of 285 (exp. 027) | Bench only; idle dimming not built |
| AT-6 | 2026-12-31 | `23e88948` | Reader setup codes for idle sleep, then button mode (no firmware change) | The idle reader is over half the draw (F-030) | No drop: still about 0.3 A (exp. 029) | Abandoned. Sleep left enabled in the reader |
| AT-7 | 2027-01-01 | `5e028594` | Battery percentage from voltage while running, not at rest | It showed 0 % for the last 11 of 31 minutes (exp. 026) | Within 5 points for 19 minutes, up to 11 high after that (exp. 030) | Kept. Reads high while charging |

## Reader (U173): when it reads

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| R-1 | before 2026-11-21 | C++ firmware | Wrote the reader's trigger on **every loop pass** while docked and still | Hands-free reading | Never known to work on hardware. It also wrote registers in big-endian order, which the Rust driver found wrong | Removed with the C++ firmware (#750) |
| R-2 | 2026-11-23 | #756, #752 | Manual trigger mode, with the trigger written **only when the wanted state changes**. This assumed the protocol sheet's "1 starts continuous decoding" | Port to Rust | Never checked on hardware at the time. On 2026-12-08 the reader read **once per trigger, then stopped**: 11 minutes with no reads while the firmware believed it was on (`bench-exp007/real-scans.log`, 18:35) | In the code. **Its assumption is refuted** |
| R-3 | 2026-11-25 | #768 | Shake guard: the trigger goes off while the docked stick moves, and back on 0.5 s after it is still | Jostling a docked stick must not scan | Not checked on its own. Turning the trigger back on also re-arms the reader, which may be why bumping the stick sometimes "woke" it | Kept, unproven |
| R-4 | 2026-12-01 | `6a5a7e91` | Clear the reader's "read again" status | Reader stuck after a read | Not checked on its own | Kept, unproven |
| R-5 | 2026-12-07 | uncommitted | Trigger written again **every 2 s** while hands-free (H-5) | Owner: the reader goes dark after one scan until the button is held | The owner's scans all read. But it re-read the item in view every 2 s: 24 reads in 80 s with a product propped (`idle-reads.log`). That gave the owner's double reader beeps and repeat counts (F-015). **The same design as R-1** | Removed 2026-12-08 |
| R-6 | 2026-12-08 | uncommitted | R-5 removed | Double reads | One read in 80 s with a product propped. Then **dark after one scan again**, as before R-5 | The current state. **Not settled: R-2 and R-5 are two halves of one problem** |
| R-7 | 2026-12-07 | uncommitted | Reader starts only once Wi-Fi has first joined (15 s at most) | Brownouts clustered just after a restart | No brownout in 10 restarts, against 3 in a row before (`bench-manual/session-7.log`). Weak evidence | Kept, unproven |
| R-8 | 2026-12-08 | uncommitted | **Automatic trigger mode** while reading is wanted, instead of a manual trigger | R-2 reads once, R-5 re-reads (exp. 008) | One read with a product propped; then two new products read with no button, no repeats (exp. 008). The light stays off until each send ends | Kept |

## Counting the same product twice

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| C-1 | 2026-11-11 | #606 | The same code in the same direction is ignored for 2 s after it is counted | Ported from C++ | Worked in host tests | Superseded by C-3 |
| C-2 | 2026-12-07 | uncommitted | The 2 s starts when the server's answer arrives, not at the read | Owner saw a double count within half a second | No double in the owner's next run (one run). **Confounded:** the double was most likely R-5 re-reading | Kept, unproven. Its reason is in doubt |
| C-3 | 2026-12-07 | uncommitted | Wait cut to 1 s, and measured from the last time the code was **seen**, so an item left in view counts once | Owner: 2 s felt too long between scans | Owner: "feels even slower". **Confounded:** 3.4 s per scan (S-1), brownouts and R-5 were all present | Undecided |

## Power and brownouts

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| P-1 | 2026-12-07 | test only | Grove 5 V output off | Is the reader's supply the load? | Brownouts 7 in 17 boots → 0 in 13, but the reader is unpowered (exp. 004) | Test only |
| P-2 | 2026-12-07 | `71ab637f` | Wi-Fi transmit power capped at 11 dBm | Brownouts while joining | Brownouts 0 in 13 restarts and 0 in a 21-boot soak on the bench (exp. 005). About 20 in real use that night (F-009 corrected) | Kept. It helps, but is not a fix |
| P-3 | 2026-12-07 | uncommitted | Reader starts only once Wi-Fi has joined | | See R-7 | Kept, unproven |
| P-4 | 2026-12-07 | uncommitted | Reader off while a scan is sent | Guess: the radio and the reader drawing together | Brownouts continued in the owner's use (`session-8.log`) | Reverted the same night |
| P-5 | 2026-12-08 | none | Overnight charge, then 10 restarts, 20 `!scan`s and 30 docked minutes | Guess: low battery | 0 brownouts and the battery held at 4.1 V. Then **2 of 10 real scans browned out at 92 to 100%** (exp. 006) | Low battery refuted (F-014) |
| P-6 | 2026-12-08 | uncommitted | Reader off while a scan is sent: **a second try of P-4** | H-7: the reader reading while the stick sends | Brownouts **4 → 9** in 15 sends with a product propped (exp. 007). Confounded by R-5 | Reverted. **Do not try a third time without new evidence** |
| P-7 | 2026-12-07 | uncommitted | `power:` line once a second: battery, USB input, 5 V output | See the supply | Found F-012 (the reader always runs from the battery) and F-013. Once a second is too slow to catch a brownout | Kept for the bench. To become telemetry |
| P-8 | 2026-12-08 | uncommitted | Bench load `!reread <s>` and `!mute on` | A repeatable real-read load, to test H-7 | 0 brownouts in 180 reads over plain HTTP, cues on or off (exp. 009). Inconclusive about the cue | Kept, bench builds |
| P-9 | 2026-12-08 | uncommitted | Bench certificate build (`STOCKBOT_BENCH_CA`), same load over local TLS | Is encryption the trigger? (H-8) | 0 brownouts in 90 reads (exp. 010) | Kept, bench builds |
| P-10 | 2026-12-08 | uncommitted | Activity note in RTC memory, saved on a brownout boot, listed by `!tlm` | See what a brownout interrupts | Caught 13 real brownouts: 6 while joining Wi-Fi, 5 mid-request, none while beeping or decoding (exp. 014) | Kept |
| P-11 | 2026-12-08 | uncommitted | Station transmit cap 11 dBm to 5 dBm, set at runtime. Goes further than P-2 | 11 of 13 brownouts were during Wi-Fi work (F-021) | 12 brownouts, 2 scans (exp. 015). Lower battery than earlier runs, so not shown to be worse | Removed |
| P-12 | 2026-12-08 | uncommitted | Bench-only `!trial on`: on battery, alternate boots between reader powered and unpowered, one test scan, restart at 15 s | Research F-023 to F-025: reader and ESP32 share one small cell | Exp. 016, run 1 (10 min): 2 of 12 powered boots, 0 of 12 unpowered. Run 2 (40 min): 94 powered boots, 52 brownouts; 93 unpowered, 0 (F-026) | Kept, bench only; switched off on the stick |
| P-13 | 2026-12-09 | uncommitted | Reader's 5 V output on only while decoding is wanted, and always on external power. Switching on waits for a request in flight. Bench `!press <hold> <every>` simulates the button | F-026: the reader's load is what the battery cannot carry | First build looped on USB: switching on during the first request browned out at once. Second build steady on USB for 60 s. Battery run is exp. 017 | On the stick, unproven |

**Pattern so far:** in experiment 007, every brownout began 0.2 to 0.5 s after one of the stick's
own cues started (H-7). Each cue powers the amplifier up (A-2). Not yet tried: real scanning with
the cues silent.

## Speaker and amplifier

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| A-1 | 2026-11-25 | #768 | Amplifier on at the first loop pass and never off | Cues | Repeating noise reported. Suspected to be the amplifier left on through resets (H-2) | Replaced by A-2 |
| A-2 | 2026-12-07 | `fbc6f1f5` | Amplifier off at boot, and on only while a cue plays | H-2 | No idle noise in a 2-minute listen (manual test 1). **New question:** each power-up may be the brownout trigger (H-7) | Kept, unproven |
| A-3 | 2026-12-08 | uncommitted | "Last one" plays the ordinary scan beep; the screen still says it | Owner wants no separate sound for it | Host tests. Not yet heard | Kept, unproven |
| A-4 | 2026-12-08 | uncommitted | A code that is not a product (such as a QR code) plays the error buzz, once per showing | Owner: the reader beeps, then nothing says it was ignored | Host tests. Not yet heard | Kept, unproven |
| A-5 | 2026-12-08 | uncommitted | Every accepted scan beeps alike (new item and out of stock too); only errors differ. Widens A-3 | Owner: "New is not bad and doesn't need my attention. Only errors need my attention" | Host tests. Not yet heard | Kept, unproven |

## Offline storage

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| S-1 | 2026-12-03 | `46174a61`, `f00abb5f` | Offline queue saved to LittleFS | Survive restarts | The mount failed on this stick | Kept, fixed by S-2 and S-3 |
| S-2 | 2026-12-07 | `c9e53d09` | Format a partition that holds no filesystem of ours | Another firmware's data in the partition (F-005) | Mounted since (F-007) | Kept, confirmed |
| S-3 | 2026-12-07 | `c58b8dc4` | Sync the file before checking its size | Every offline scan was refused (F-008) | Offline scans saved, kept through a restart and a power-off, and delivered (manual tests 7 and 8) | Kept, confirmed |

## Screen

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| D-1 | 2026-12-07 | `1364cfaf` | A result stays 10 s, then the ready screen returns | Owner's request | Manual test 3 passed | Kept, confirmed |
| D-2 | 2026-12-07 | `74b4f7e7` | The 10 s starts when the server answers | "Saved scans sent" flashed for 0.6 s | Shown for 4 s (bench) | Kept, confirmed |

## Network

| # | Date | Build | Change | Why | Result | Status |
|---|---|---|---|---|---|---|
| N-2 | 2026-12-08 | uncommitted | Bench command `!server <url>`: keeps Wi-Fi, drops the pairing, restarts to pair again | Follow a scan end to end on a local server without the owner | The stick moved to the [bench server](bench/README.md), paired from an injected code and delivered one `!scan` to its database. One sample, new product: 1.4 s from send to beep, about 1.2 s of it in the server | Kept, bench builds |
| N-3 | 2026-12-08 | uncommitted | Scans and heartbeats keep one connection open; a stale one is replaced and the request repeated | 1 s of each scan was connection setup (N-1, F-017) | Read to beep 1.22 s to 0.19 s over local TLS; reconnected after a proxy restart with no lost scan. **No help with brownouts:** 15 on battery (exp. 013). Not checked: the deployed server, a Wi-Fi drop mid-connection (may wait 10 s before reconnecting) | Kept for speed |
| N-1 | measured | | Nothing tried | | 3.3 to 3.5 s from read to beep on all 20 bench scans. Each scan opens a new encrypted connection (exp. 006) | Open |
