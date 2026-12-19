# 020 — Direct USB-powered AtomS3 Lite and U173

Compare the same U173 and replacement cable on a second host. Isolate the reader from LCD, hub, external button, Wi-Fi, storage and server traffic. The reader is powered as soon as USB is connected. An ESP reset alone does not provide a reader cold start.

## Build and flash

Local diagnostic ID 20d4c483f272 from the modified bench worktree. In firmware/rust/crates/stockbot-scanner-esp with the project's ESP toolchain and STOCKBOT_BUILD_SHA set to a unique local identifier, run:

~~~powershell
cargo.exe build --example atom_reader --release --locked --offline --features atoms3lite_u173_bench
~~~

The example uses GPIO2 SDA, GPIO1 SCL and the Atom's built-in GPIO41 button. It primes the reader with a version read, waits 100 ms, requests manual mode and counts raw reads and product classifications without logging their contents. Hold the front button for auto mode (30 s maximum per hold), release for manual. Counters measure detections, including repeats. The firmware cannot post inventory events.

Windows identified the Atom on COM5, distinct from the StickS3. Confirmed ESP32-S3 revision 0.2 and 8 MB via espflash 3.3.0 board-info. Owner waived backup. Flashed with usb-reset, explicit 8mb size, generated bootloader, committed partitions_8mb_ota.csv and the atom_reader ELF. Private local bundle in target/atom-probe-20d4c483f272.

| File | SHA-256 |
| --- | --- |
| atom_reader | 319f834e2ec9e5cc07ad9cbe00c416015b1cb6899184f2879c080e79aa3c7285 |
| bootloader.bin | d0756b42c98b3db55d68fdfea6486c3e1d96fc4549201f8e281db0e11e3a5970 |
| partitions_8mb_ota.csv | e15cd4641cabcea09871271e257ab094f491e0904d89e803f69e40d0b56a654c |

## Results

- Empty Grove port baseline passed. COM5 reported the expected build, no attached reader and increasing retry count. No user data or pairing was needed.

- Reader connected directly, PC USB on COM5. Build 20d4c483f272 reported U173 version 3. Opening the monitor coincided with a USB_UART_CHIP_RESET. From the first successful probe at 2143 ms through 129643 ms uptime the reader stayed present for 127.5 seconds with no I2C faults, brownouts, telemetry gaps over 2.1 seconds or further resets. One non-product read appeared at initialization and counters then held steady. This passes one powered idle check. The USB reset prevents treating this as a fully observed reader cold start. Private capture reader-direct-01.log.

- Direct button and product test passed locally on COM5. The owner observed light on, a beep when showing the baking-powder barcode, and light off on release. The Atom reported the button down and auto mode on at 235713 ms uptime. At 237393 ms reads advanced from 1 to 2 and products from 0 to 1. At 237723 ms the button and auto mode were off, reads reached 3 and products stayed at 1. The extra raw read was not classified as a product. Its cause is unknown. Through 306063 ms there were no I2C faults, further products, resets or serial gaps. This confirms one product classification, not SKU identification or delivery. The probe retains no barcode and has no network. Private capture atom-product-01.log.

### Alternating-product test

The full single-product capture ended at 436623 ms uptime with three raw reads, one product and zero faults. The next offline diagnostic is build 514ae949659f, flashed on the same COM5 Atom with the same generated bootloader, committed OTA table and USB reset settings. ELF SHA-256 9ddf4ea0d954a6c8f14bd11b283f7a9da60fbef8572aa44368e40628dfb840f1. Version 3 was detected, with one initial non-product read. The probe uses the production cooldown filter, gives the first two products temporary A/B labels in RAM and reports accepted counts plus the first-to-last elapsed time. Keep the button down continuously for A B A B A B and release. Six accepted events at one per second span about five seconds. Counts survive a monitor timeout while powered but reset on reboot. This is a local filter result only.

**Count passed for one alternating burst.** One continuous press produced eight product reads. The first two A sightings were 540 ms apart. B first appeared at +1050 ms and repeated 1200 ms later. The filter dropped the second sighting of each. Accepted sequence ABABAB at offsets 0, 1050, 3570, 5910, 7290 and 8970 ms. The release added one non-product read. There were no I2C faults or resets during the burst. The owner heard three initial beeps. Audio was not recorded, so a one-to-one mapping of beeps to reads is unknown. The average interval was 1.794 s. This run did not establish sustained 1 Hz throughput, handling of consecutive identical items, or server delivery. Private log burst-1.log.

### Network candidate

Build 83b9a227d716, ELF SHA-256 e2f8c62276ce963601a030cec2024965b0f74ab5e6341f9c43111193d1639288. Local bundle target/atom-direct-83b9a227d716. Flashed on COM5 with espflash 3.3.0, usb-reset, 8 MB override, generated bootloader and committed OTA table. Verified the isolated TLS server returned HTTP 200 from the PC. The Atom detected U173 firmware 3 and started the setup access point, also after an intentional USB reset. The radio reports up in access point mode. This does not prove station association. After phone provisioning, the Atom reported Wi-Fi up and reader ready on COM5. The isolated server confirmed pairing and the Atom entered Paired. One synthetic product injected via the bench serial command increased server receipts from 548 to 549. The new device had one distinct receipt linked to one pending stock-out entry for one unit. No reset appeared during this check. This bypassed optical decoding. Set STOCKBOT_BENCH_CA and STOCKBOT_ATOM_DIRECT_URL to the local test CA and TLS endpoint (private IPv4 address on port 47614), then build the atoms3lite_u173_bench target without the example flag. The opt-in variant pins the client to that endpoint, uses an isolated atom_test configuration namespace and RAM scan queue, skips U120 initialization and maps the front button to trigger only. Use the phone setup portal for Wi-Fi. Never put secrets in chat or logs. Pair with an isolated bench code and verify receipt IDs before any further hardware changes. Restart durability, physical display and external button remain untested.


### Physical scan on the paired Atom

Passed for one presentation. The user scanned baking powder. The server receipt count rose from 549 to 550. The two distinct client IDs from the Atom referenced one pending stock-out row with two total units, both recognized as baking powder. The first was the serial control at 00:11:27 UTC and the second the physical test at 00:15:20 UTC. The serial capture ended at 00:14:50 and a follow-up at 00:15:47 showed the same boot nonce, paired, reader ready and zero waiting. Raw read count and physical scan latency were not captured. This was the isolated server only.

### USB upload throughput

Passed for 60 serial inputs on the isolated LAN. Alternated two known bench products via !scan every second (59.016 s first to last). Each command had one waiting=1 then waiting=0 before the next input. From host write start to observed queue clearance, nearest-rank p95 was 276 ms, range 115–355 ms. The 63 status samples stayed on the same boot. Server receipts increased 550 to 610 with 60 new distinct client IDs, 30 per product. Pending stock-out units for this Atom rose from 2 to 62 across three grouped rows. Private timing file burst60-counts.log. This measures the upload path only. Optical acquisition, battery power and the live service remain outside this result.

### Physical alternating run with Wi-Fi

The isolated server gained six distinct receipts (610 to 616), all pending stock-out, three units per product in ABABAB order. Pending units rose from 62 to 68. No change in boot nonce. In physical-alternating-1.log the reader classified seven product reads over 8.957 s. The read at 00:25:37.567 UTC came 435 ms after the previous one and did not enqueue. The six queued units drained within 1.664 s of their respective reads, using the next empty queue as an upper bound. Peak backlog was two. This measures time after decoding, excluding time spent aiming. Ten alternating uploads at 1 Hz remain unverified.

Continuous mode switched off four times, each followed 32–95 ms later by a rejected 10-byte read. Two muted error cues were logged. One valid product read arrived while continuous mode was off. Do not discard all reads after release or all 10-byte values. Reproduce with no code in view to separate reader behavior from packaging.

The operator estimates six scans and reported using the U173 button to get the Atom responding, then holding the Atom continuously. The Atom logged three early on periods (1.457 s, 186 ms and 157 ms). The first accepted product arrived about 2.1 s after the third off event, consistent with independent reader-button use. The final on period lasted 7.992 s and produced five accepted products over 4.705 s. There is no independent presentation count or direct U173 button trace. No confirmed loss, and the reason for the initial lack of response is unresolved.

### Blank surface and explicit trigger comparison

Build 83b9a227d716 failed visible illumination on both physical holds with no barcode present. The Atom logged continuous mode on for 1.231 s and 2.445 s. Each off transition was followed by a rejected 10-byte read (32 ms and 96 ms later). Across the two sessions this occurred on six of six releases. The contents and cause remain unknown.

Local experimental build a0f0efc90640 on COM5 keeps manual mode selected, writes REG_TRIGGER on the edges, then schedules another trigger 300 ms after a result if still held. The ID is derived from scanner_u173.rs, not a Git revision. ELF SHA-256 2d984617922761f7dfb9809766b3ad26fb1e9064f8a7f8f9643cd6683f879258. Bootloader and OTA partition hashes match the previous build. The isolated Atom rejoined Wi-Fi with pairing preserved.

Two simulated three-second holds completed with no U173 read on release, and the press scheduler confirmed off. No optical feedback sensor is available, so the manual trigger log proves I2C writes only. Private capture manual-01.log.

**Physical trigger and single upload passed once.** On a0f0efc90640, the operator saw illumination on a blank surface and heard a beep on the next hold with baking powder, using just the Atom button. The first hold produced no result. The second trigger started at 00:40:08.015 UTC, one product was logged at .267, the queue rose to one and returned to zero at .563, and the reader rearmed before release at .595. No rejected release reads or extra units. Isolated server receipts increased from 616 to 617 with one new baking-powder receipt and pending stock-out units from 68 to 69. Read to observed queue clearance was 296 ms. No reset in the capture. Repeated presentations during one hold and cold-start reliability remain unverified on this build. Host scanner-core tests passed with ignored tests. Go coverage unavailable because the shell could not locate go.

### Ten alternating products with explicit triggering

**Count passed.** On USB, a0f0efc90640 delivered ten distinct client IDs in ABABABABAB order to the isolated server. Five per product, each one unit pending stock-out. Total receipts rose from 617 to 627 and Atom pending units from 69 to 79. Boot nonce matched before and after, Wi-Fi up and queue empty afterward. Whole-second scan times ran from 00:45:29 to 00:45:43 UTC (roughly 1.56 s per interval). The burst fell between manual-01.log and manual-02.log. No per-scan latency, raw read count or trigger continuity measurement is possible from these receipts alone. Sustained 1 Hz, identical product handling and power-bank operation remain unverified for this build.

### Five separate presentations of one product

**Count passed at the observed pace.** On a0f0efc90640 the operator presented baking powder five times during one continuous Atom hold. manual-02.log shows five product reads, each followed by waiting 1 then 0. The isolated server gained five distinct receipts (627 to 632) and five pending stock-out units (79 to 84), all for baking powder. No reset, rejected result or backlog. Host-observed read-to-empty intervals were 125, 158, 324, 124 and 155 ms. Device read intervals were 1773, 1842, 1913 and 1795 ms. Every interval exceeded 1500 ms. This does not demonstrate removal detection or correct counts at 1 Hz.

### Stationary barcode failure

**Failed on a0f0efc90640.** The operator held baking powder in view for about five seconds and reported repeated beeps. In manual-02.log ten product decodes occurred in one hold at offsets 0, 461, 926, 1406, 1859, 2262, 2723, 3132, 3584 and 5109 ms on the device clock. Reads 1 and 10 each enqueued and drained. The isolated server gained two distinct baking-powder receipts (632 to 634) and pending stock-out units increased from 84 to 86. No reboot or server retry duplication. The last read was 1525 ms after its predecessor. The duplicate filter restarts a 1500 ms timer on every sighting. The last gap passed the timer while the trigger was still held. The cause of that longer optical gap is unknown.

The [V3 I2C register map](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/770/UnitQrcode.pdf) documents result status and physical button state, with no explicit barcode departure event. Replaying these two traces with 1600 ms accepts one stationary and five separate units, but accepts only one of five identical decodes spaced 1000 ms apart. A fixed threshold cannot both reject this 1525 ms gap and accept one-second repeats. A conservative option is to require a fresh press for consecutive identical products while allowing alternating codes during a hold. This changes the interaction and has not been flashed.

### Fresh press for consecutive identical products

The operator accepted the fresh-press interaction. Trigger-only mode remembers the last product successfully enqueued. An Atom button press clears that product on the rising edge. Repeated consecutive reads stay suppressed across any pause and through release. A different product still counts immediately and permits the prior product again. Docked hands-free mode retains the timed cooldown. The U173 can still beep on each optical read.

The stationary trace failed before the change (two units) and passed afterward (one unit). Offline controller tests also covered a late read after release, a quick re-press and ten alternating products. The scanner-core suite passed, including all 17 docked_hands_free tests. The repository Go coverage script could not locate go.

Local build 4c848036be3f (derived from the reader and controller source, not a Git SHA) flashed to the verified Atom on COM5. ELF SHA-256 2d4c9fc259d8184d8deceaa9f1503f31fd695bfce4bb96354f1f75d4453b6ff5. Bootloader and partition checksums match the previous build. Wi-Fi and pairing persisted. Two identical serial inputs two seconds apart without a press generated one queue transition and one pending stock-out unit on the isolated server (634 to 635 receipts, 86 to 87 units). Optical hold and release/re-press verification still pending.

**Physical fresh-press check passed for three productive holds.** Build 4c848036be3f, COM5, fresh-01.log. The three windows starting at 00:58:27.815, 00:58:39.225 and 00:58:40.369 UTC had 9, 2 and 11 product reads including two reads that arrived just after release. Each window enqueued exactly one unit. Queue clearance took 255, 127 and 137 ms. Three new distinct baking-powder receipts (635 to 638), pending stock-out units 87 to 90, same boot and zero waiting afterward. The operator estimated three clicks. Other trigger on/off events without reads occurred before and after these windows. The log alone cannot tell whether those were deliberate, so physical button reliability remains open.

### Power-bank comparison setup

On direct PC USB the serial log shows the U173 unavailable for part of 01:00–01:01 UTC, then available again at 01:01:11. USB serial dropped at 01:01:27.950 and reopened at 01:01:30.765. Power-on and USB reset records followed. The next reader fault at 01:01:52 recovered at 01:02:02. The isolated server's device API received both scanner_i2c events from different boots plus the power-on and USB reset records at 01:02:32 UTC. Cause of the interruptions unknown. No recorded brownout in this interval. At 01:02:44 UTC the server baseline was 638 total receipts, 90 Atom units, queued 0, dropped 0. The server reports version 0.1.0. The serial capture establishes the exact build 4c848036be3f.

### Power-bank startup and first scan (2026-12-18 UTC)

**One scan passed.** After the operator connected the Atom to a power bank, the isolated server recorded one baking-powder stock-out at 04:21:05. One new distinct receipt (638 to 639) and one pending unit (90 to 91). No second receipt by 04:21:54. At 04:21:15 the server recorded reset_power_on and scanner_i2c at uptime zero on the same boot. The reader recovered enough to complete the scan. The fault cause is unknown. The server reported zero waiting and zero dropped. Last verified local build 4c848036be3f, no reflash since USB verification. Remote telemetry alone does not provide the full build identifier. No physical latency measurement on battery.

The next check at 04:22:27 showed the same boot with uptime rising from 59 to 119 seconds, no new diagnostic events and still 639 receipts. No brownout reported in this window. Sustained power-bank use remains untested.

### Power-bank mixed burst

From 04:24:31 through 04:24:45 UTC the server received eight distinct stock-out receipts, alternating baking powder and corn starch four times each. Pending units 91 to 99, total receipts 639 to 647, unchanged at 04:25:22. Same boot at 299 seconds, queued and dropped both zero, no new diagnostic events. Operator reported presenting corn starch twice consecutively. No consecutive corn starch receipts appeared. One uninterrupted hold should suppress the second, but server data cannot establish button transitions or raw reads. If there were ten presentations and one repeated pair within a hold, nine units were expected and one remains unexplained. Delivery completeness unverified.

### Controlled repeat on the power bank

**Count and order passed.** The reported presentation sequence was baking powder, corn starch, corn starch during one hold, then corn starch and baking powder on separate presses. Splitting the final two different products does not change the expected unit count. The isolated server recorded baking powder, corn starch, corn starch, baking powder at 04:27:36, :38, :43 and :47 UTC. Four distinct stock-out receipts (647 to 651) and four pending units (99 to 103). Same boot at 420 seconds, zero queued or dropped and no new diagnostic events. The result matches the fresh-press rule. No USB trace was available to verify raw decodes, exact button edges or capture-to-upload latency.

### Return to PC USB

Server reported 960 seconds of uptime on the bank boot before the switch. On return to COM5 the operator's Atom still had 4c848036be3f. Server telemetry shows power-on and scanner_i2c at uptime zero, followed by a USB reset coincident with opening the serial monitor with -NoReset. USB boot detected U173 v3 and retained pairing. First Wi-Fi attempt logged ESP_ERR_WIFI_STATE, then the same boot reached the isolated server at 04:38:18 UTC with uptime 59 s, zero queued and zero dropped. No brownout reported. Investigate recurring startup I2C faults separately from changes to the Grove bus. Display disabled in this build.

### Assembled U120 and U173 on Grove

Operator assembled the LCD and scanner on the Grove converter and reconnected the Atom to the PC. Built the opt-in atoms3lite_u173_lcd feature with the same isolated TLS endpoint, CA, atom_test namespace, RAM queue and trigger-only behavior. Local ID 39c268e3c8a9, derived from firmware sources. Private bundle target/atom-lcd-39c268e3c8a9. The display, screen, U173 and docked/trigger tests passed (51 tests). Repository coverage script blocked by missing Go.

- ELF SHA-256 9d5401fc03a88547fafe7245b0c564fc04f3b7b3e7fc345f8ea93e334593ce1c
- Generated bootloader SHA-256 d0756b42c98b3db55d68fdfea6486c3e1d96fc4549201f8e281db0e11e3a5970
- Committed OTA partition table SHA-256 e15cd4641cabcea09871271e257ab094f491e0904d89e803f69e40d0b56a654c

Verified Atom on COM5 before and after flashing. From the bundle the equivalent command is `espflash flash --port COM5 --flash-size 8mb --before usb-reset --bootloader bootloader.bin --partition-table partitions_8mb_ota.csv stockbot-scanner-esp`. Flash succeeded. The serial capture began after early initialization. The controller requested S2Idle, reported reader ready and stayed paired. Wi-Fi recovered after ESP_ERR_WIFI_STATE. Pre-scan count 651 receipts and 103 Atom units. No visual result inferred from the screen model.

At 04:45:33 UTC the isolated server confirmed the display build's USB boot at uptime 59 s with zero queued and dropped. A separate preceding power-on boot reported scanner_i2c at uptime zero. No brownout reported in these records.

### First physical scan with LCD and U173

**Passed on USB, isolated server.** The operator saw the orange STOCK OUT header, Ready to scan and Queues for review, then Baking powder and an automatic return to idle. At 04:47:44.548 UTC the first U173 decode was logged. The queue rose to one at .917 and cleared at 04:47:45.501 (953 ms from first logged decode). The reader produced a second result near release at 04:47:45.534 without another enqueue. One distinct baking-powder receipt, pending stock-out, one unit (651 to 652 receipts and 103 to 104 Atom units). The result footer trace read “Queued -1 - 0 on hand - Check app”. Boot unchanged, no new diagnostic events, no logged LCD or reader errors during this scan. One scan does not verify burst throughput with the LCD active.

### Alternating physical burst with LCD

**All ten decoded products delivered.** On 39c268e3c8a9, one Atom button hold from 04:52:50.118 to 04:53:08.217 UTC produced ten U173 product reads, ten distinct server receipts in strict alternating order (five baking powder, five corn starch), and ten pending stock-out units. Receipts rose from 652 to 662, Atom units from 104 to 114. No independent presentation count. Same boot, peak waiting one, no new device faults or drops observed.

First to last logged read took 16.410 s (mean interval 1.82 s). Read-to-observed-queue-clear intervals in ms were 960, 1038, 1124, 1050, 1189, 1104, 1140, 1053, 1103 and 1048. All ten cleared in under two seconds. This includes display work and is not a direct measure of server latency. The screen trace showed two buffered/sending updates and one result per scan (30 total). The observed pace does not establish sustained 1 Hz or isolate the display as the limiting factor. Next comparison: same timed 1 Hz serial workload with LCD enabled, then check whether intermediate redraws can be coalesced without obscuring offline or error states.
