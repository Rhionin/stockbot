# StickS3 recovery checkpoint

## Hardware status

The StickS3 is powered off. It repeatedly made an unexpected sound after CI candidate 47281157937 was flashed, and the sound stopped when powered off. Its cause is unknown. The user will turn the device off if a sound loop recurs. Continue local build and flash iterations after making a change intended to address the failure. Keep speaker volume below 75%.

The flashed candidate was source `9a737183effad558d4c5851fc2c4d084cce4948b`, build `26d20f639ab3af7b87d47f33ed97b6c5e430b847`, target `sticks3_u173`. On boot the display showed ready and Wi-Fi reconnected. Serial output reported `Corrupted dir pair at {0x0, 0x1}`, `mount failed (-84)`, and `Offline storage unavailable; scans will be refused: ESP_FAIL`. The cause of the mount failure is unknown.

Preserve pairing/NVS and the LittleFS partition. Do not erase, format, factory-reset or change the partition layout without explicit authorization. Two read-only backup attempts using espflash 3.3.0 failed to produce data. The most recent used `espflash read-flash --port COM4 --before usb-reset 0x620000 0x100000 <unique-file>`. It identified the ESP32-S3 and 8 MB flash, then was interrupted after the sound recurred. Both local output files have zero bytes. The serial port can change; identify it each time. Raw storage and serial logs stay local.

## Changes in this branch

- Show the existing storage-unavailable screen at paired startup if queue recovery fails, and retain scan refusal.
- Disable the amplifier before codec initialization, enable it after successful configuration, and attempt to turn it off on failure. This addresses a possible cause of the noise, which remains unverified on hardware.
- Add a regression for paired startup with unavailable storage and scan refusal.

## Verification

The scanner-controller test suite passed 54 tests using `cargo +stable test --locked --offline -p stockbot-scanner-core --test scanner_controller`. The required `scripts/test-coverage.sh` could not run because Go was unavailable in Git Bash. The Windows release firmware built successfully with `CARGO_WORKSPACE_DIR` set to the scanner ESP crate, Python 3.11, and `firmware/stockbot.ps1 Build -TargetDir C:\sbr`. The build at `C:\sbr\xtensa-esp32s3-espidf\release\stockbot-scanner-esp` reflects these changes but has not been flashed. The short target directory and workspace setting were both necessary to discover LittleFS metadata and avoid Windows path limits.

## Next steps

Inspect and verify the local candidate and generated bootloader and partition table. Resume hardware testing locally while preserving data, with serial capture and the user ready to switch off a repeated sound. Establish a read-only backup before any storage recovery decision. Confirm the storage error is shown rather than ready, inspect whether the amplifier fix prevents the sound, and diagnose the LittleFS mount without assuming existing data can be discarded. Once storage is available, verify boot and pairing, offline scan persistence and replay, battery behavior, speaker cues and diagnostics. Record each physical result separately.
