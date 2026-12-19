# 022 — Atom LCD offline capture and replay

2026-12-19 UTC. AtomS3 Lite, U173 and U120 on PC USB. Local build e0fc06fbeacc is the Git tree prefix for [b1764a62](https://github.com/Rhionin/stockbot/commit/b1764a621ebfb68feb2d746649c12deb780906cf). Use the isolated TLS service from [020](020-atom-direct-reader.md). This test exercises the controller and persistence via serial injection. It does not measure optical decoding, battery life, or real household delivery.

## Storage design

A private read-only capture of the 1 MiB region starting at 0x620000 returned exactly 1,048,576 bytes of 0xff. No filesystem was initialized. Keep that region and the partition layout intact. This bench profile uses the atom_queue namespace alongside the existing atom_test settings. Default NVS reinitialization on startup errors is disabled for Atom direct builds.

Each scan occupies a separate slot with FIFO sequence and one SBR1 record. In esp-idf-svc 0.51.0 set_blob removes its target before writing. Only stage into a free slot. A single committed u64 publishes the live slots and format version. An acknowledgment clears its bit before best-effort cleanup. A cut between steps can leave an unreferenced blob, or an unacknowledged record that retries with its original client_scan_id. Missing live slots, invalid record checksums and failed boot-counter saves prevent further captures. Recovery requires reboot after fixing the problem. Never erase the namespace to clear an error.

The 60-slot cap is specific to this experiment. Available NVS space also depends on settings, diagnostics and fragmentation. Test near-full recovery on any new configuration. Drain before changing firmware, particularly before going back to the older RAM-only build. That build cannot see this queue.

## Reproduce

Check the Atom USB identity and current port each time. Use the private bench CA and direct URL from 020, ESP-IDF v5.3.6 and STOCKBOT_BUILD_SHA=e0fc06fbeacc. From the ESP crate, run:

```powershell
cargo.exe build --release --locked --offline --features atoms3lite_u173_lcd
```

From a private bundle containing the matching files, with $p set to the verified port (COM5 here):

```powershell
& "$HOME\.cargo\bin\espflash.exe" flash --port $p --flash-size 8mb --before usb-reset --bootloader bootloader.bin --partition-table partitions_8mb_ota.csv stockbot-scanner-esp
```

SHA-256 for the local files

- ELF d34efd3a51c65b1ebe0b9ed0756dbcbc6c4cfd007c773a12276ab40f5745a321
- Bootloader d0756b42c98b3db55d68fdfea6486c3e1d96fc4549201f8e281db0e11e3a5970
- Partition CSV e15cd4641cabcea09871271e257ab094f491e0904d89e803f69e40d0b56a654c

Verify paired state and zero waiting before testing. Take a private snapshot of the bench database. From the repo root stop only the proxy with `docker compose -f firmware/bench/docker-compose.yml --profile tls stop tls`. Use firmware/stockbot.ps1 Monitor with -NoReset and timed -Send commands. At 3 s send !wifi off, then !scan with two alternating private bench fixtures once a second at 7–67 s inclusive. Expect 60 accepted and one refused. Send !screen at 68 s, !reboot at 73 s and !screen at 88 s. Use !tlm for boot history (the original run's !telemetry commands were unrecognized). Restore the proxy with `docker compose -f firmware/bench/docker-compose.yml --profile tls start tls` even if the run fails. Compare new receipt IDs and pending units by device and product with the snapshot.

## Observations

| Check | First build e0fc06fbeacc | Repeat ae2f8780b02b |
| --- | --- | --- |
| Paired USB, serial input at 1 Hz | 60 accepted, one refused | 60 accepted, one refused |
| First queue count after software restart | 60 while proxy stopped | 60 before Wi-Fi association |
| Full screen model | Incorrectly reported 500 and briefly showed CHARGING | Reported 60 and no charging banner |
| Upload | First observed empty at 19:33:11 UTC after proxy restart | Empty by 20.345 s uptime with proxy available throughout |
| Server delta | 60 distinct IDs, 30 pending units per fixture | Another 60 distinct IDs, 30 pending units per fixture |

The repeat used [5b3b68ad](https://github.com/Rhionin/stockbot/commit/5b3b68ad7a4e8c496057acfee2f8768163d2876a), ELF SHA-256 734517965cac145b8bf8c700bfee47539c3d238acc24b9ecb39cae04b3b0bab4, same bootloader and table. Leave TLS running for this variant, use !tlm at 70, 86 and 140 seconds, and capture through 142 seconds. The full-screen vector fixture must supply the actual 500-record count when simulating the larger queue.

Serial evidence in private nvs-burst.log, nvs-drain.log and nvs-repeat.log (redacted)

```text
19:32:23.344 e0fc06fbeacc ms=936 wifi=joining reader=true state=Paired waiting=60 queue=nvs
19:33:11.622 e0fc06fbeacc ms=49741 wifi=up reader=true state=Paired waiting=0 queue=nvs
19:36:37.523 ae2f8780b02b MEMORY FULL / 60 scans waiting / Scans won't save
19:36:40.570 ae2f8780b02b ms=928 wifi=joining reader=true state=Paired waiting=60 queue=nvs
19:36:59.984 ae2f8780b02b ms=20345 wifi=up reader=true state=Paired waiting=0 queue=nvs
```

The Atom's isolated stock-out queue increased from 334 to 394 to 454 pending units, with 120 additional distinct client IDs across both runs. Neither overflow attempt added a unit. The display evidence is the board's screen trace, without human visual confirmation. No unplanned reset was observed. A software reboot invokes a telemetry checkpoint. Sudden power removal mid-write and interruption after server commit before device acknowledgment remain physical acceptance tests. The single replay measurement is not an online p95 latency benchmark.

## Diagnostic compatibility

The original server allowlist lacked all five storage and refusal codes. A batch containing scan_refused could block diagnostic ingestion even though ordinary scan delivery worked. The firmware keeps pending events, then omits diagnostics for the rest of that boot on a 400 response. [The server patch](https://github.com/Rhionin/stockbot/commit/44342c1be7769ea18b5ea46486866a9d6d9ea06a) extends the explicit list and tests all five via authenticated heartbeat and the device list. Raw barcode data remains disallowed. This is event ingestion only. Do not assume the server accepts the separate per-boot summary unless it actually acknowledges telemetry.

### Handoff for the bench

Run a fresh local server image built from the patched checkout. The tested PC uses a private Compose image override named stockbot-bench:atom-offline for the stockbot service, with the original bench-data volume and TLS proxy. A stale stockbot-bench:local image can reintroduce the rejection. Rebuild from the current code before switching images. Do not copy target/, credentials, serial logs or raw snapshots into a build context or issue.

Use !tlm before and after a restart, then allow two minutes for two batches of up to four events. The boot target string atoms3lite_u173_bench is shared with the LCD feature. Use the build ID and ELF digest above to distinguish it. The scanner-core suite passed 545 tests with one ignored. The authenticated server test TestDeviceDiagnosticsRetentionAndInvalidBatches passed in a local Docker Go environment.

After the isolated server upgrade and another software reboot with zero waiting, the database recorded the two original scan_refused events in separate batches at 19:40:10 and 19:41:09 UTC. Boot suffix 52be5fa5 at 110 s and 418e3aea at 73 s matched the corresponding board events. The second heartbeat showed 119 seconds of uptime, zero waiting and zero dropped. Pending units remained 454. The board journal and server database establish automatic recovery of these events after a scheduled restart. Abrupt loss before a journal checkpoint is still unverified.
