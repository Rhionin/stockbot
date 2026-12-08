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
| F-007 | Formatting a partition with no superblock in blocks 0 and 1 gives a mounted queue that stays mounted. | `experiments/002-storage-header.md`, build `c9e53d090a3d`, 2026-12-07 |
| F-008 | ESP-IDF's LittleFS reports an open file's size as last synced. Checking it before `sync_all` refused every offline scan. | `experiments/003-offline-save.md`, builds `3e5039961036` and `c58b8dc40ee2`, 2026-12-07 |
| F-009 | At full Wi-Fi power the StickS3 browns out while its 5 V output feeds a decoding U173, mostly while joining Wi-Fi and at restart. Capping transmit power at 11 dBm stops it. | `experiments/004-brownout-supply.md`, `005-brownout-tx-power.md`, 2026-12-07 |
| F-010 | Offline scans are saved, survive a restart and are delivered after reconnecting. Not yet tried: losing power rather than restarting. | `experiments/003-offline-save.md`, build `71ab637ff400`, 2026-12-07 |
| F-011 | A real barcode read by the U173 reaches the server: the product name shows on the screen and the stock out appears in the review queue. | Owner at the bench; two scans, `scansAccepted:2`, `scansRefused:0`, build `71ab637ff400`, 2026-12-07 |

## Open hypotheses

### H-2: the repeating noise is the amplifier left on through an ESP32 reset

The amplifier enable is a pin on the power chip, which an ESP32 reset does not touch. Firmware up
to `9a737183` switched it on at the first loop pass and never off. The rival explanation is a cue
playing in a loop, which the `cue` telemetry lines would show.

Fix under test: amplifier off first thing at boot, and on only while a cue plays (`amp_gate.rs`).

Settled by: `experiments/001-amp-noise.md`.

### H-4: the first amplifier clear at boot can fail after an abrupt reset

Three boots logged `amplifier off at boot = false`: two right after a brownout and one after a USB
reset. Power setup clears the same pin again moments later, so nothing audible is expected.

Settled by: logging the I2C error from that first clear across repeated abrupt resets.

### H-3: a full diagnostic journal reads back as empty

NVS strings were read into a 512-byte buffer; sixteen journal entries are longer. Found by reading
the code, never observed. The buffer is now 4000 bytes.

Settled by: filling the journal on a device and reading it with `!tlm` after a reboot.
