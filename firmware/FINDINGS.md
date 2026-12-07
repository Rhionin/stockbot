# StickS3 findings

What we know about the hardware, and how we know it. Check here before debugging, and add here
after an experiment.

## Rules

- A claim is a **hypothesis** (`H-n`) until an experiment settles it. A settled claim is a
  **finding** (`F-nnn`), confirmed or refuted.
- Evidence is a log or telemetry line, tied to a build and a date. "It seemed to work" is not
  evidence.
- Change one thing per experiment. Use `experiments/TEMPLATE.md`.
- Code or a PR that claims a hardware fix cites its ID here. Unproven code may land only with a
  hypothesis that names the experiment which will settle it.
- Reopen a confirmed finding only with new evidence.
- Never erase, format or repartition a device that may hold queued scans without the owner's
  approval at that moment.
- Keep the speaker below 75% volume.
- Raw logs and flash dumps stay off the repository. Experiment files carry redacted excerpts.

## Confirmed

| ID | Finding | Evidence |
|---|---|---|
| F-001 | Flashing needs `--flash-size 8mb --before usb-reset` and the committed OTA table. Without the size the bootloader reports 4 MB and rejects the table. | Bench, PR #786 (`HARDWARE-sticks3.md`) |
| F-002 | The board can appear as COM3 normally and COM4 in download mode. Look the port up each time. | Bench, PR #786 |
| F-003 | The Windows build needs a short target directory (`-TargetDir C:\sbr`) and `CARGO_WORKSPACE_DIR` set to the ESP crate, or the LittleFS component is not found. `stockbot.ps1` sets the latter. | Build, 2026-12-07 |
| F-004 | `espflash monitor` with redirected output captures nothing useful. Use `stockbot.ps1 Monitor`. | `serial.log` of 59 bytes, bench of CI run 47281157937, 2026-12-07 |

## Open hypotheses

### H-1: the storage partition holds foreign data, so it is never formatted

`Corrupted dir pair at {0x0, 0x1}` and `mount failed (-84)` mean blocks 0 and 1 are not a LittleFS
superblock. Stockbot kept scans in RAM until PR #827 and no mount has succeeded since, so the
partition is most likely left over from earlier firmware. The format-only-if-blank rule would then
refuse scans on any StickS3 that ever ran something else.

Settled by: reading `0x620000`, length `0x2000`, and looking for the `littlefs` magic.

### H-2: the repeating noise is the amplifier left on through an ESP32 reset

The amplifier enable is a pin on the power chip, which an ESP32 reset does not touch. Firmware up
to `9a737183` switched it on at the first loop pass and never off. The rival explanation is a cue
playing in a loop, which the `cue` telemetry lines would show.

Fix under test: amplifier off first thing at boot, and on only while a cue plays (`amp_gate.rs`).

Settled by: `experiments/001-amp-noise.md`.

### H-3: a full diagnostic journal reads back as empty

NVS strings were read into a 512-byte buffer; sixteen journal entries are longer. Found by reading
the code, never observed. The buffer is now 4000 bytes.

Settled by: filling the journal on a device and reading it with `!tlm` after a reboot.
