# StickS3 findings

What we know about the hardware, and how we know it. Check here before debugging, and add here
after an experiment. What has been tried, kept or not, is in [ATTEMPTS.md](ATTEMPTS.md): read the
section for a part before changing it.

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
| F-007 | Historical experiment only. Current firmware refuses nonempty unrecognized partitions to protect recoverable data. Formatting a partition with no superblock in blocks 0 and 1 gives a mounted queue that stays mounted. | `experiments/002-storage-header.md`, build `c9e53d090a3d`, 2026-12-07 |
| F-008 | ESP-IDF's LittleFS reports an open file's size as last synced. Checking it before `sync_all` refused every offline scan. | `experiments/003-offline-save.md`, builds `3e5039961036` and `c58b8dc40ee2`, 2026-12-07 |
| F-009 | At full Wi-Fi power the StickS3 browns out while its 5 V output feeds a decoding U173, mostly while joining Wi-Fi and at restart. Capping transmit power at 11 dBm made them rarer but did not stop them (see H-6). | `experiments/004-brownout-supply.md`, `005-brownout-tx-power.md`; 21 brownouts in use on build `74b4f7e71782`, 2026-12-07 |
| F-010 | Offline scans are saved, survive a restart and are delivered after reconnecting. Not yet tried: losing power rather than restarting. | `experiments/003-offline-save.md`, build `71ab637ff400`, 2026-12-07 |
| F-012 | The U173 always runs from the battery, through the power chip's boost converter, even on USB. On USB the power chip reports the boost on (`cfg=0x1f`) and its 5 V input/output not valid (`src=0x05`). With the boost off, the reader is not found. | `power: vbat=… cfg=0x1f src=0x05` lines, build `74b4f7e71782-dirty`; `U173 not found` in `bench-exp003/boost-off.log`, 2026-12-07 |
| F-013 | Under load on bench-PC USB, the battery reading swings from 3.35 V to 4.16 V within seconds and USB input sags to 4.54 V. The on-screen percentage (25% to 98% within minutes) is not meaningful then. | 1 Hz `power:` lines over six bench scans, build `74b4f7e71782-dirty`, 2026-12-07 |
| F-014 | **Refuted:** that brownouts need a low battery. At 92 to 100%, two of ten real scans browned out. A full battery did give no brownouts without real reads. | `experiments/006-brownout-battery.md`, build `74b4f7e71782-dirty`, 2026-12-08 |
| F-015 | Writing the U173's trigger while it is decoding starts a new read, so it reads, and beeps for, the code in view again. A command repeated every 2 s (added for a suspected dropped trigger) made the owner's double beeps and counted a product left in view over and over. Without it: one read in 80 s. | `idle-reads.log` (24 reads, gaps of 2.0 s) and `idle-reads-2.log` (1 read), 2026-12-08 |
| F-011 | A real barcode read by the U173 reaches the server: the product name shows on the screen and the stock out appears in the review queue. | Owner at the bench; two scans, `scansAccepted:2`, `scansRefused:0`, build `71ab637ff400`, 2026-12-07 |
| F-016 | Over plain HTTP on the local network, 180 real reads each followed by a send gave no brownout, cues on or off, and read to beep was 0.22 s (median). The 3.4 s seen with the deployed server is therefore connection and server time, not the stick reading or beeping. | `experiments/009-brownout-cues-silent.md`, build `74b4f7e71782-dirty`, 2026-12-08 |
| F-017 | Over TLS on the local network, 90 real reads each followed by a send gave no brownout, and read to beep was 1.22 s (median), against 0.22 s over plain HTTP. So about 1 s of each scan is setting up the encrypted connection, and encryption alone does not cause brownouts. | `experiments/010-brownout-tls.md`, 2026-12-08 |
| F-018 | On battery, with the owner scanning by button against local TLS, the stick restarted 12 times (10 brownouts) while 16 scans went through. All 16 recorded scans reached the server, so the offline queue holds up through brownouts. | `experiments/011-owner-scans-on-battery.md`, 2026-12-08 |
| F-019 | Keeping one connection open for scans and heartbeats cut read to beep over local TLS from 1.22 s to 0.19 s (median), and it recovered from a server restart with no lost scan. | `experiments/013-keep-connection-open.md`, 2026-12-08 |
| F-020 | The kept connection does not reduce brownouts on battery: 15 in the owner's next session, against 10 before. | `experiments/013-keep-connection-open.md`, 2026-12-08 |
| F-021 | On battery, brownouts happen with the amplifier off and the reader not decoding. Of 13, 6 interrupted the Wi-Fi join after a restart, 5 a request, and 2 neither. | `experiments/014-what-brownouts-interrupt.md`, 2026-12-08 |
| F-022 | Capping Wi-Fi transmit power at 5 dBm does not stop the brownouts on battery: 12 in a session that got 2 scans through. Battery charge was lower than in earlier runs. | `experiments/015-lower-transmit-power.md`, 2026-12-08 |
| F-023 | Power design (schematic V0.6): the ESP32-S3 runs from a 600 mA buck (JW5712) on the shared system rail. Ideal diodes (CH213K) feed that rail from USB 5 V or the battery. The Grove 5 V that feeds the reader comes from a separate 1 A boost (SY7088). On USB the buck has 5 V in; on battery it has under 4.2 V. M5Stack rates full load at 519 mA at 4.2 V and warns that speaker volume over 75% on battery causes reboots. | StickS3 schematic `K150_Stick_S3_PRJ_V0.6` and docs page (docs.m5stack.com/en/core/StickS3), read 2026-12-08 |
| F-026 | On battery with nothing touched, the stick browned out in 52 of 94 boots with the reader powered and in 0 of 93 with the reader's 5 V output switched off. Each boot joined Wi-Fi and sent one scan. With the reader off, the same stick, battery and Wi-Fi never browned out. | `experiments/016-brownout-reader-power.md`, build `74b4f7e71782-dirty`, 2026-12-08 |
| F-024 | Our power-chip start-up matches M5Stack's own library (M5Unified): the same I2C sleep and watchdog writes, and it also turns the Grove 5 V on by default. There is no vendor power setting we skip. | M5Unified `Power_Class.inl`, `M5PM1_Class.inl`, `M5Unified.inl`, read 2026-12-08 |
| F-025 | The brownout detector is already at its lowest threshold, about 2.44 V (`CONFIG_ESP_BROWNOUT_DET_LVL=7`). A brownout means the 3.3 V rail fell by about 0.9 V, not a slight dip. | Build sdkconfig; ESP-IDF v5.3.6 `esp32s3/Kconfig.system`, 2026-12-08 |

| F-027 | The same U173 and replacement Grove cable run on an AtomS3 Lite, but restart this StickS3 as soon as its reader supply turns on, even on PC USB with Wi-Fi off. This points to the StickS3's supply. It does not show whether this unit or the design is at fault. **The StickS3 is parked** until a second StickS3 or a measurement of its power rails is available. | `experiments/019-verified-reader-loads.md`, `020-atom-direct-reader.md`, 2026-12-16 to 18 |
| F-028 | On the A151 Atomic Battery Base, fully charged, the AtomS3 Lite with U173 and U120 ran about 31 minutes on one boot with no brownout while idle (reader not decoding, no scans). One run. | `experiments/023-atom-battery-base.md`, build `ae2f8780b02b`, 2026-12-30 |
| F-029 | (was H-15) The Atom's `scanner_i2c` at power-on was a normal slow reader start reported as a fault. With 3 s of grace, four power-on boots logged none, against five of five before. | `experiments/025-atom-product-build.md`, build `8f7654243e3b`, 2026-12-30 |
| F-030 | Idle on USB with the battery full, the Atom, U173 and U120 average 1.45 W (285 mA at 5 V), against the battery base's 300 mA limit. Without the U173 the average is 0.69 W (132 mA). The U120 backlight is about 0.06 W. The reader's idle sleep and button-mode setup codes did not lower it. | `experiments/026-atom-loaded-battery.md` to `029-atom-reader-idle-sleep.md`, builds `2ca4a83768fc` and `23e8894822bb`, 2026-12-31 |
| F-031 | In two runs of two, the battery base carried 100 injected scans over 30 minutes: all delivered, one boot, no brownout entry, dark 30 to 31 minutes after power-on. The cell fell to about 3.0 V. | `experiments/026-atom-loaded-battery.md` and `030-atom-battery-percent.md`, builds `23e8894822bb` and `5e028594cdf5`, 2027-01-01 to 02 |
| F-032 | On the Atom, 70 injected scans were each counted once through lost replies (30 scans, 40 replies dropped), a 14 s server outage and a 19 s Wi-Fi outage mid-burst. One boot, queue empty afterwards. | `experiments/031-atom-lost-replies-and-outages.md`, build `5e028594cdf5`, 2027-01-02 |

## Open hypotheses

### H-14: the Atomic Battery Base can carry the Atom, reader and LCD for a grocery session

Estimated 200 to 300 mA at 5 V against a 300 mA rating and 0.63 Wh usable, so 25 to 40 minutes
(handoff estimate, unmeasured). The Atom has run 8.6 hours on PC USB without a reset.

The idle half held (F-028, about 31 minutes). Scanning load is still untested.

Settled by: a loaded battery run, planned once the firmware can report battery voltage and inject
scans on its own.

### H-13: powering the reader only while scanning lets the stick scan on battery

The reader's load is the cause (F-026), but switching it on while Wi-Fi transmits browned the
stick out even on USB (experiment 017, first build). So the switch-on must not land on a request.

Settled by: `experiments/017-reader-power-on-demand.md`.

### H-12 (closed, confirmed): the reader's draw leaves the battery unable to carry the radio

Confirmed on 2026-12-08 (F-026). The text below is the reasoning before the run.

Brownouts happen with the reader idle (F-021), and it is powered from the battery all the time
(F-012). On battery the reader's boost and the ESP32's buck both draw from one small cell (F-023).
M5Stack itself reports reboots from a comparable extra load, the speaker at high volume. A 0.9 V
collapse (F-025) points at the cell sagging under the combined load, not at firmware. If the
unpowered boots still brown out, the stick cannot carry Wi-Fi on this battery at all.

Settled by: `experiments/016-brownout-reader-power.md`.

### H-11 (closed): the radio's transmit peaks are what the battery cannot carry

Lowering the transmit power from 11 to 5 dBm did not help (F-022). That does not clear the radio:
receiving and processing draw power too.

### H-9: brownouts during scanning need the stick to be on battery alone

The owner scanning unplugged got 10 brownouts in about 3 minutes (F-018). The same build and server
gave none in 90 reads on PC USB (F-017). Power, button use and handling all differed.

Settled by: `experiments/012-brownout-on-battery.md`.

### H-8 (closed): brownouts need the encrypted connection each scan sets up

Refuted as a sufficient cause on 2026-12-08 (F-017).

### H-7 (closed): brownouts come from the stick's cue landing on a busy reader

Refuted on 2026-12-08 (F-021): 13 brownouts with the amplifier off and the reader not decoding.

### H-5: in manual trigger mode the U173 reads once per trigger, then stops

The firmware writes the trigger once and expects the reader to keep decoding (ATTEMPTS R-2). On
2026-12-08 it read one product, then read nothing for 11 minutes, while the firmware still believed
it was on, until the button rewrote the trigger (`bench-exp007/real-scans.log`). Rewriting the
trigger every 2 s kept it reading, but it re-read whatever was in view (F-015, ATTEMPTS R-5). Both
symptoms fit this one behaviour.

Settled by: after one read, a different barcode is not read until the trigger is written again,
with nothing else changed. Then try automatic trigger mode, which has never been tried, as a
separate experiment.

### H-6 (closed): brownouts need a low battery

Refuted on 2026-12-08 (F-014, `experiments/006-brownout-battery.md`). The reader always runs from the
battery (F-012), and the battery sags under load (F-013), but a full battery still browned out
during real scans.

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
