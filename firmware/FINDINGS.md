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
| F-005 | The storage partition mount fails because it holds another firmware's leftovers, not our data: blocks 0 and 1 are erased, and a MicroPython filesystem starts at block 33. Formatting only a wholly erased partition refuses scans forever on such a device. | `experiments/002-storage-header.md`, build `fbc6f1f5e8d4`, 2026-12-07 |
| F-006 | The bench can run unattended over USB: `espflash` flashes and reads flash with `--before usb-reset`, and `stockbot.ps1 Monitor` resets the board, logs it and sends console commands. | `boot.log`, build `fbc6f1f5e8d4`, 2026-12-07 |

## Open hypotheses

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
