# 025: One AtomS3 build behaves like the tested bench prototype

- Hypothesis: the `atoms3lite_u173_bench` target alone now does what the separate direct-LCD build did
  in experiments 021 and 022, and H-15 in `../FINDINGS.md`.
- Date: written 2026-12-29, before the run
- Build: `8f7654243e3b`, ELF SHA-256 931e898287a7768129510de8dbc0fab51100902ac1ae706594403833ecd92f0c,
  flashed after the battery baseline in experiment 023. Same bootloader and partition table as 022.

## The one change

`atom_direct` no longer changes behaviour. The bench address only says where to connect. Also: a
press that starts while running only scans, Wi-Fi setup and factory reset need the button held from
power-on, and the reader gets 3 s to start before a failure counts.

## Prediction

- 60 serial scans at one a second: 60 distinct receipts, p95 under 2 s (021 measured 0.5 to 0.6 s).
- 60 offline scans, restart, reconnect: all 60 delivered once (022).
- Five power cycles: no `scanner_i2c` at 0 s (H-15). One or more means refuted.
- A 15 s hold while running: scans only, with no setup screen and no reset.

## Evidence

PC USB, isolated bench server, 2026-12-30 UTC. Scans injected over serial at one a second.

| Check | Result |
| --- | --- |
| Live burst | 60 sent, 60 cleared, one boot. Send to empty queue: median 383 ms, p95 520 ms, max 1315 ms. Server receipts 1002 to 1062 |
| Offline, server stopped and Wi-Fi off | 61 sent, 60 saved, 1 `scan_refused` |
| Software restart, server still stopped | 60 waiting before and after |
| Server restored | Empty 11.9 s later. Server receipts 1062 to 1122 |
| Boot after restart | `U173 ready at 0 (firmware 3)`, `bench: reread_s=0 mute=true`, no brownout entries |

Baseline for H-15, old build `ae2f8780b02b`: all five recent power-on boots (b21, b22, b24, b25,
b26) logged `scanner_i2c` at 0 s.

Owner's hands-on checks, same build. The owner reported all done with nothing wrong.

| Check | Result |
| --- | --- |
| Power cycles | Four power-on boots recorded (b30 to b33), none with `scanner_i2c`. Five were asked for |
| 15 s hold while running | Owner: no setup screen, no erase. Pairing intact afterwards. No log of the hold itself |
| Real read of one product | One new receipt for a known product (1122 to 1123) at 05:08:00 |

Also seen: a 10-byte non-product read just after a USB-reset boot, ignored, as in experiment 020.

## Verdict

**Confirmed.** The single build matches experiments 021 and 022. H-15 holds on four power cycles
against five of five failures before (F-029). One real read is not a test of scanning throughput.
