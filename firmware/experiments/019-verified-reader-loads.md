# 019 — Verify reader power and isolate reset conditions

## Why the earlier trials were ambiguous

The controller started the power HAL after scanner initialization. On the StickS3 I2C target the power HAL enabled the Grove boost independently of the scanner. The scanner could therefore report an off request even though the power configuration register had bit 3 set. An output voltage reading alone cannot prove the current drawn by the reader. The amplifier, LCD and charge input use GPIO3, GPIO2 and GPIO0 respectively. Their initialization does not set the boost bit.

During the last stationary USB capture on the previous image there were seven observed brownout boots (799–805) and seven distinct receipts. Replaying the 32 consecutive readings from boot 799 shows why one second is too short for this stationary sample. With a 1.5 second quiet interval they count once. This is a heuristic. Two identical presentations a second apart cannot be reliably distinguished from a stationary item without another signal. A fresh trigger press bypasses the filter. Different products can be accepted every second.

## Local diagnostic image

Built from a modified worktree based on 74b4f7e71782af50f795e1ba5d1a4efa0e4ddd06. The ID is a local build identifier, not a Git revision. The isolated TLS server had 548 receipt rows at the harness check. Each hardware session takes its own baseline. Local evidence in target/matrix-* includes private database snapshots. Never commit it.

- Build ID 5e204e61c214
- ELF SHA-256 e55005b33cc260093d9628546009e0ae3f2e41dd56f6c98e1a2515851dcd4f5b
- Generated bootloader SHA-256 d0756b42c98b3db55d68fdfea6486c3e1d96fc4549201f8e281db0e11e3a5970
- 8 MB OTA table SHA-256 e15cd4641cabcea09871271e257ab094f491e0904d89e803f69e40d0b56a654c

The diagnostic build overrides normal triggers, ignores stored simulated presses and mutes StickS3 cues. The U173 can still beep. It starts disarmed with the reader off. A trial expires after 145 seconds or on reset. The scanner owns normal boost transitions and verifies writes. A power-down request can also force the output off and invalidates cached state. Only the diagnostic build enables the background scan worker. Pairing and heartbeat calls remain synchronous. A successful local save precedes upload and only the matching server ID can remove a record.

## Reproduction

Run from the worktree root in a fresh PowerShell process with the isolated bench server and TLS proxy running. Supply -PythonPath for a non-default Python 3 installation. Build once with firmware/bench/matrix.ps1 -Action Build. Use -Action SelfTest for synthetic traces and -Action Check to test the isolated counter. Use -Action Flash -BuildId 5e204e61c214 for this preserved image or -Action Run -BuildId 5e204e61c214 if it is already on the device. The script requires a single Espressif USB serial interface. Unplug other ESP devices. Confirm the target and do not erase, format or change partition layout.

| Mode | Reader boost | Wi-Fi | Decode |
| --- | --- | --- | --- |
| A | Off | Connected | Off |
| B | On | Stopped | Off |
| C | On | Connected | Off |
| D | On | Stopped | Auto |
| E | On | Connected | Auto |

Keep labels out of view during the first comparison. Five 120-second windows per mode share a boot and are separated by verified idle time. These are load cycles, not independent cold boots. Require consistent boot nonce, power readback, Wi-Fi state and reader setup. A register check does not measure a transient rail dip. A reset, lost port, telemetry gap or state discrepancy stops the run. Treat interrupted windows as inconclusive unless a reset is confirmed. Do not automatically re-arm after a reset. Inspect stored boot records to classify a lost port.

## Acceptance still required

Repeat the discriminating loads on battery and USB bank with power source and boot identity recorded. Serial loss alone cannot establish a pass. If electrical isolation remains ambiguous, measure the rails or compare a second unit. Hold catalog and purchasing decisions until that evidence is available.

The final handheld session needs 100 intentional items in 30 minutes, bursts of 5–10 at one item per second, zero unexpected resets, every item delivered exactly once and at least 95 accepted within two seconds on a healthy network. Receipt totals alone cannot establish identity, latency or inventory effects. Test physical removal and identical products separately. Keep the household untouched.

## Results

The 533 core tests and the simulated five-mode harness passed. The host coverage script could not run because Git Bash lacked Go. On PC USB (COM4) with no label in view, all five A windows passed on b812. The reader output was low with boost disabled. The port closed about 0.70 seconds after the first B command, before a B status sample. Boot b813 records a brownout. Last activity at 639021 ms indicated verified boost on, decoding off, USB present, amp off, no join or HTTP request, battery sample 4032 mV. Radio driver state had not been independently sampled. Reopening COM4 resulted in a separate USB reset b814. Storage mounted and the receipt count stayed at 548. Remaining modes skipped on this image.

### Staged transition on COM4

Build 4a1cca114c9c (same modified base, same bootloader and partition table, ELF SHA-256 88a1836696bcbfb66bf6397ebdf4ffa615b426b703b809830ece511ca1f0cecd) separates Wi-Fi shutdown from boost enable by 11 one-second samples. The first Grove I2C probe is delayed until at least two seconds after boost enable. On b815 all 11 samples showed Wi-Fi stopped and boost off. The final sample was at 20860 ms, followed by a verified boost-on activity snapshot at 21327 ms and a brownout boot b816. The 467 ms difference is an upper bound from the last off sample to the last saved activity, not a measured dip duration. No reader command was due yet. The StickS3 amp, HTTP and decoding requests were off. U173 autonomous startup behavior was not measured. Opening the monitor led to b817 (USB reset), with storage mounted. Receipt count unchanged at 548. Do not infer the failing component or battery capacity from this evidence.

The five A windows yielded 603 verified active samples on one boot. Output readings across that capture ranged from 14 to 20 mV. After b817 the staged firmware was disarmed with Wi-Fi up, no reader power and no decoding. This is a diagnostic idle state. It cannot scan normally.

Commands from the repository worktree (use the same local Python for each command)

~~~powershell
$python = "$env:LOCALAPPDATA\Python\pythoncore-3.11-64\python.exe"
& .\firmware\bench\matrix.ps1 -PythonPath $python -Action Flash -BuildId 5e204e61c214
& .\firmware\bench\matrix.ps1 -PythonPath $python -Action Flash -BuildId 4a1cca114c9c -Modes B -Repeats 1
~~~

Both sessions used espflash flash --port COM4 --flash-size 8mb --before usb-reset with the verified build's generated bootloader, committed partitions_8mb_ota.csv and ELF. The follow-up monitor used -NoReset -CaptureSeconds 12 -Send '1:!matrix stop','5:!tlm' after verifying COM4 again. The USB monitor can itself reset the chip. Private event logs are under target/matrix-run-8b405239e902434293649735dddc7f2f and target/matrix-run-c393c1c036854bcfbe86f8a3f87b2929, with after-b.log under each local build directory.

For the unloaded control physically disconnect Grove first. Run the same staged build with -Action Run -BuildId 4a1cca114c9c -Modes B -Repeats 1 -Unloaded. Require boost on, reported output at least 4500 mV, Wi-Fi stopped, no reader response and decoding off. Missing-reader warnings are expected. This test checks output stability under no load only.

### Unloaded comparison, 2026-12-16

With the Grove cable disconnected at the StickS3 and USB still attached to the PC, the staged build 4a1cca114c9c passed five 120-second B windows on COM4. Used -Action Run -BuildId 4a1cca114c9c -Modes B -Unloaded with -Repeats 1 then -Repeats 4. No reflash. Both sessions stayed on boot b817 (nonce 5ae5ef40), including the transitions back to Wi-Fi connected and boost off after each window. No reset or scan was observed. Isolated receipts stayed at 548. Private logs are under target/matrix-run-0d367ce37abe42268e68d4830ee47b13 and target/matrix-run-9d4b29fa64894b6390aec583b3342d17.

The PM1 reported 5130–5234 mV after startup. Three initial readings with the enable bit already set were 892–898 mV before reaching operating voltage. No scope measurements were made. This distinguishes reader assembly attached versus disconnected, without isolating the cable, U173 startup current or StickS3 supply under load. Test the cable alone next. Use the same -Unloaded comparison only with the U173 detached. Keep the open connector clear of conductive surfaces. If the cable alone passes, compare a known-good reader/cable or measure the power rails under load. Battery capacity, powered scan reliability and throughput remain unverified.

### Grove cable only, 2026-12-16

The user connected the Grove cable at the StickS3 only, with the U173 detached. PC USB COM4, same build 4a1cca114c9c, same boot b817 (nonce 5ae5ef40). Ran firmware/bench/matrix.ps1 -Action Run -BuildId 4a1cca114c9c -Modes B -Repeats 5 -Unloaded with the local Python path. All five 120-second windows passed with Wi-Fi stopped, boost enabled, no reader response and decoding off. Across 604 active status samples there was no reset. After one initial 878 mV transition sample, enabled rail readings were 5122–5234 mV. Each cycle returned to Wi-Fi up and boost off. Isolated receipts remained at 548. Private log in target/matrix-run-0474cc5b3e8b4aeeb6512dbab5b8d09f/events.log.

The cable alone did not reproduce the fault. This leaves the loaded path unresolved, including cable or connector resistance, U173 startup current and the StickS3 supply. A known-good replacement Grove cable with the original U173 is the simplest next substitution. If unavailable, compare another reader or measure startup rails. The diagnostic firmware is disarmed. No battery or scan acceptance result follows from these unloaded tests.

### Replacement Grove cable with original U173, 2026-12-16

PC USB COM4, staged build 4a1cca114c9c, no reflash. Ran firmware/bench/matrix.ps1 -Action Run -BuildId 4a1cca114c9c -Modes B -Repeats 5 with the local Python path. First startup failed. The remaining four were skipped. On b817, the same boot that passed all unloaded comparisons, 11 status samples verified Wi-Fi stopped and reader boost off. Last off sample at 7351584 ms. Final activity at 7352051 ms indicated boost requested and confirmed on, USB present, battery sample 4112 mV, no decoding request, amplifier, join or HTTP activity. Boot b818 recorded reset_brownout. As with the original cable, the interval between samples was 467 ms, before the two-second delay to the first reader I2C probe elapsed. This is not a measurement of the duration of the transient.

Reopening COM4 gave a separate USB reset b819. Storage mounted, Wi-Fi reconnected and mode 0 confirmed reader power and decoding off. Isolated receipts stayed at 548. Private logs under target/matrix-run-9061fe68c5944c51a26764d1b3eb5573/events.log and target/matrix-4a1cca114c9c/after-replacement.log.

Swapping the cable did not resolve the fault. The most informative next bench step is a scope capture of the Grove 5 V and StickS3 3.3 V rails during a single controlled start, ideally with reader current measured too, or cross-testing the U173 with a known-good second host. No conclusion yet about the specific failing component, battery capacity or successful loaded scanning.

### Electrical research after the cable substitution

- [StickS3 specifications](https://docs.m5stack.com/en/core/StickS3) list 5 V unloaded and **4.88 V at 380 mA maximum** for Grove (about 1.85 W). They list a 250 mAh cell. The full-load consumption figure is a separate board measurement. Component ratings on [the controller schematic, pages 1–2](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/1207/K150_Stick_S3_PRJ_V0.6_20251111_2025_11_17_16_10_24.pdf) do not supersede the connector rating. The schematic annotates 190 mA charging current. Actual charging current at reset is unknown.
- [M5PM1 register table, p. 6](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/1207/M5PM1_Datasheet_EN.pdf#page=6) and [M5Stack driver](https://github.com/m5stack/M5PM1/blob/main/src/M5PM1.cpp#L3124-L3145) agree with Stockbot's change from 0x17 to 0x1f. Bit 3 selects external 5 V output. Bit 0 allows charging in both states. A readback does not measure rail stability.
- [U173 specifications](https://docs.m5stack.com/en/unit/Unit_QRCode) do not give a startup-current limit. [U173 schematic](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/627/SCH_UNIT_QRCODE_V1.0.pdf) shows the engine supplied from the 5 V input, with the STM32 on a local 3.3 V regulator. Holding off the host's first command does not prevent the engine powering up.
- Previous USB logs read U173 firmware version 3. The [published v3 application](https://github.com/m5stack/M5Unit-QRCode-Internal-FW/blob/a0052af96624ca6ec692423d749fea15870beb41/code/qrcode/Core/Src/main.c#L202-L221) attempts an automatic-mode command to the engine on first I2C access, even before handling the requested register write. For subsequent testing, prime with a version read, wait, then request manual mode and verify actual light/idle behavior. The [mode register](https://github.com/m5stack/M5Unit-QRCode-Internal-FW/blob/a0052af96624ca6ec692423d749fea15870beb41/code/qrcode/Core/Src/main.c#L285-L303) is software state. This potential sequencing issue cannot explain the staged pre-probe resets. Matching version numbers do not establish binary identity.
- Prioritize a scope capture triggered on Grove enable, observing Grove 5 V, ESP 3.3 V and if available the reader current and USB input. A secondary USB-only firmware comparison could temporarily inhibit charging and restore it immediately after the trial, including on reboot. It cannot resolve battery-only failures. Do not apply power to Grove with output enabled ([M5Stack input warning](https://docs.m5stack.com/en/arduino/m5sticks3/m5pm1)). No hardware, firmware or charging changes made during research.

### USB charging inhibited, mode F, 2026-12-16

Build 8cbc5e1d4fe9 from modified base 74b4f7e71782af50f795e1ba5d1a4efa0e4ddd06. ELF SHA-256 7666f7a40cb8ab802ca018cb0bd6a346623f15c0cd8fd87e4757639442512610. Same generated bootloader and committed 8 MB partition table hashes as above. On COM4 with the replacement cable and U173 attached, ran firmware/bench/matrix.ps1 -Action Flash -BuildId 8cbc5e1d4fe9 -Modes F -Repeats 1 with local Python. Flash used usb-reset and explicit 8 MB size. No erase or partition changes.

F requires USB present, charger enabled and boost off. It records a restore marker before disabling charging, verifies the setting, stops Wi-Fi and uses B's staged reader start. On stop, expiry or boot it restores charge enable and clears the marker after readback. The setting controls permission to charge. Current is unmeasured.

**Failed.** On b820 the power configuration went from 0x17 to 0x16. Eleven samples confirmed Wi-Fi off before boost. Last off sample 21092 ms with USB present, charge enable clear, restore marker set. Final retained activity 21483 ms with reader supply verified on, 4148 mV battery sample, no speaker, join, request or decode command. The 391 ms interval precedes the first scheduled I2C probe. b821 recorded brownout. The monitor reconnect registered a separate USB reset b822. Verified mounted storage, Wi-Fi up, reader off, cfg 0x17, USB present, charge enable set and restore marker clear. Receipts unchanged at 548. Private logs in target/matrix-run-86168574d0f74c93b7e2a17628ef966d and target/matrix-8cbc5e1d4fe9. No scan acceptance or battery test conducted.

The charger-off change alone does not make this configuration reliable. Do not infer a measured peak current or failed component. Without measurement equipment, compare the same reader on a second host. The existing atoms3lite_u173_bench target passed cargo check --release --locked --offline --features atoms3lite_u173_bench (two unused-method warnings). A direct reader-only bench variant should substitute serial display for U120 and use the isolated test server. Check cold starts before scanning. If stable, compare PC USB with a USB bank while leaving the reader attached. This tests externally powered portability only. [AtomS3 Lite specs](https://docs.m5stack.com/en/core/AtomS3-Lite) do not guarantee a specific available Grove peak current. All 534 core tests and the six-mode harness simulation passed. Go coverage remained blocked by missing go in Git Bash.
