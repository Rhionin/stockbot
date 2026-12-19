# 021 — AtomS3 Lite with U120 and U173 at one input per second

2026-12-18 UTC. USB COM5, ESP32-S3 revision 0.2, U120 and U173 on the Grove converter. The Atom remained paired to the isolated LAN TLS bench. No household data was used. The scanner queue on these builds is in RAM.

## Method

Using the local Atom direct build settings from [experiment 020](020-atom-direct-reader.md), set STOCKBOT_BUILD_SHA to a distinct local build ID and select the atoms3lite_u173_lcd feature. Keep the bench CA and private HTTPS endpoint unchanged. Verify the intended port and an empty queue before flashing with usb-reset, explicit 8 MB, the generated ESP-IDF bootloader and the committed OTA partition table. The local build IDs below identify modified sources, not Git commits.

Wait for the expected build, Wi-Fi up, reader ready, paired, and waiting zero. After 2.5 s, inject 60 alternating known bench products with the serial !scan command at 1000 ms intervals using a monotonic PC clock, with no barcode in view. Record send times and queue depth changes. Match each decrease in waiting count to the oldest unacknowledged input. Poll until the final queue is empty, and compare distinct device receipt IDs and unit counts against a fresh pre-run server snapshot. Use the nearest-rank p95. The timing includes serial handling and LCD work before the queue trace. It excludes optics, and cannot be interpreted as HTTP latency alone.

The baseline draws a pending screen at capture and another on submission. The optimized Atom LCD build delays those screens up to 350 ms on a single online background scan. Fast replies draw the result directly. Backlog, offline operation and failures bypass the delay. Unchanged backlight levels no longer cause a bus write. Other targets keep their original progress timing.

## Evidence

- Baseline 39c268e3c8a9, ELF SHA-256 9d5401fc03a88547fafe7245b0c564fc04f3b7b3e7fc345f8ea93e334593ce1c
- Candidate 10846c5fc4f5, ELF SHA-256 b8bdc51b2a83955aead96ac39b70ecd0035a7f6926a945360e301377d99ccf9c
- Both use the bootloader and partition hashes recorded in experiment 020.

| Run | Receipts | Median ms | p95 ms | Max ms | Peak pending | Progress screen transitions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 60 | 1284 | 1512 | 1547 | 2 | 120 |
| Candidate after flash | 60 | 378 | 501 | 1401 | 2 | 3 |
| Candidate same boot | 60 | 388 | 629 | 1218 | 1 | 1 |

All 180 inputs cleared within 2 seconds. Every run added 30 units per product with 60 distinct new receipts. Total server receipts progressed 662 → 722 → 782 → 842, and Atom pending stock-out units 114 → 174 → 234 → 294. No reset within a run, no optical reads or reported reader faults during injection. Both optimized runs used the same boot. The first-to-last input spans were 59.003, 58.998 and 58.992 seconds.

The two optimized runs recorded 62 and 61 LCD pushes with changed rows. The original firmware did not measure physical transfers. Its 120 progress transitions and 48 result transitions are privacy-filtered state traces. Consecutive results differing only in product name can have identical traces. The 350 ms delay is not a guarantee every intermediate result is displayed under load.

Private timing files in target/atom-direct-83b9a227d716 are lcd-before.log, lcd-after.log and lcd-warm.log. Firmware bundles are in target/atom-lcd-<build ID>. Scanner-core suite passed 541 tests with one ignored. The repository Go coverage script could not run because Go was missing in Git Bash. The physical follow-up below used the same candidate.

## Physical follow-up, 10846c5fc4f5 on COM5

One continuous hold produced 15 strictly alternating accepted scans (eight baking powder, seven corn starch) in 14.374 s from first to last logged read. Mean interval 1.027 s across 14 intervals. All 15 produced an LCD transfer and the queue cleared before the next product. Three further reads during that hold produced no additional entries. Three subsequent presses each added one baking powder. The display had no changed rows to push for these identical results. The trace shows no progress screens during the burst.

The isolated server gained 18 distinct receipts (842 to 860) and 18 pending stock-out units (294 to 312). Across these 18, the median time from logged optical decode to queue clearance was 269 ms, maximum 585 ms. No restart, new device faults, reported drops or pending backlog. This is consistent with the operator's description of the mixed burst. No independent presentation count or visual assessment of flicker. The short burst approached one product per second. Sustained 1 Hz remains unverified.

The operator reported good performance and no issues with the beeping sound or rate. Keep the current display timing and reader feedback as the baseline for the next reliability tests.

## Source checkpoint

The bench-only fallback for forcing a load with rejected codes now uses an existing product test fixture instead of a household product. This fallback was disabled on the Atom for the runs above. No image built from this substitution was flashed. Use the local build ID and ELF digest above for device identification. Wi-Fi settings, TLS keys, raw serial logs, database snapshots and local binaries remain private.
