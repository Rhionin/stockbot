# Scanner hardware handoff and battery research

Start here for the AtomS3 Lite branch. The StickS3 status, attempt log and experiments 001–019 describe earlier investigations. Keep these separate from acceptance results on the Atom.

## Latest offline checkpoint

[Experiment 022](experiments/022-atom-offline-queue.md) supersedes the earlier RAM-only queue for Atom direct builds. It records two 60-scan USB recovery tests, the refusal at capacity, display corrections, diagnostics compatibility and the remaining power-cut tests. Read this before flashing an older build.

## Reproducing the working prototype

The code checkpoint is [6b46b943](https://github.com/Rhionin/stockbot/commit/6b46b9436700b7b1a70170bec4101d61dce799cd). The tested local build ID was 10846c5fc4f5, not a Git revision. [Experiment 021](experiments/021-atom-lcd-throughput.md) records its ELF digest, inactive bench fixture difference, performance and limitations. [Experiment 020](experiments/020-atom-direct-reader.md) describes assembly, wiring, boot files, direct-reader tests and the isolated LAN server. Those builds used a separate atoms3lite_u173_lcd feature, since removed: atoms3lite_u173_bench now behaves the same way on its own. For a bench build add STOCKBOT_ATOM_DIRECT_URL, STOCKBOT_BENCH_CA and a fresh STOCKBOT_BUILD_SHA, which change only where it connects and which pairing and queue it uses. The URL must be a private IPv4 HTTPS address on port 47614. Use the [bench server](bench/README.md), never a real household for synthetic loads. Check the TLS CA and server address after moving networks.

The Atom drives a U173 in I2C mode and a U120 on a shared Grove bus. The assembled converter appears to be an [A162](https://docs.m5stack.com/en/accessory/Grove_Converter). Use only the Atom USB input in this configuration. Identify the actual board and port each time. COM5 was historical. A monitor open can reset USB even with -NoReset. Preserve NVS and existing partitions. Do not format, erase, repartition or assume a blank storage region. Do not publish barcodes, keys, household data, snapshots or raw traces.

| Observation | Evidence and limits |
| --- | --- |
| StickS3 brownouts | [019](experiments/019-verified-reader-loads.md) narrowed the issue to reader load even with charging and radio off. No measured peak or proven failed part. Leave brownout protection on. Stop if abnormal sound loops recur and keep configurable volume below 75%. |
| Atom on USB | Two optimized 60-input runs, all delivered once. Physical follow-up delivered 18 events with a maximum 585 ms from read to queue clear. No independent count of presentations. |
| Trigger policy | Hold for different products. Release and press again for consecutive identical products. The U173 lacks a documented departure event. Beeps are optical reads, not delivery confirmation. |
| Display | Progress waits up to 350 ms for one online scan. Keep offline and error feedback immediate. Operator accepted responsiveness and beep behavior. |
| Portable power | The reader-only Atom delivered scans from a borrowed external supply. This does not validate the LCD on battery, capacity, charging or a specific power bank. A startup scanner_i2c event can precede working reads. |
| Reliability work | Atom direct now keeps atom_test pairing and a separate 60-slot atom_queue. Software restart and replay passed on USB. Verify sudden power loss, network interruption during acknowledgment and battery operation before product use. |

## Power and enclosure decisions

The goal is a low-cost handle-sized scanner that usually lives on a dock. A grocery session of roughly 25–30 minutes is a useful experiment, not a hard minimum. Soldering is acceptable. The ordered part's exact model has not been confirmed. The [AtomS3 Lite](https://docs.m5stack.com/en/core/AtomS3-Lite) needs external power. Trigger release stops decoding but does not cut the shared Grove supply. Neither the board nor its USB enumeration measures total scanner current.

Indicative single-unit USD prices from December 2026 research, before freight. Recheck stock, battery ratings, dimensions and price before a design freeze.

| Candidate | Tradeoffs |
| --- | --- |
| [A151 Atomic Battery Base](https://docs.m5stack.com/en/atom/Atomic_Battery_Base) ([store](https://shop.m5stack.com/products/atomic-battery-base-200mah), $5.95) | 24 × 24 × 23.93 mm, 3.7 V 200 mAh, 5 V 300 mA maximum. Manual charge/boost switch prevents seamless charging. Voltage sensing on G8 does not measure current. Good low-cost experiment. |
| [PowerBoost 1000C](https://www.adafruit.com/product/2465) plus [protected 2500 mAh pack](https://www.adafruit.com/product/328) ($34.90) | Load sharing, Micro-USB, 5.2 V nominal output, 1 A class. USB-A jack requires soldering. Pack is 50 × 60 × 7.3 mm, wide for a grip. Check battery discharge capacity, polarity and allowable charge current. Do not substitute a small pack without checking the 1 A charge rate. Follow the manufacturer's supervision and enclosure precautions. |
| [BQ25185 boost board 6106](https://www.adafruit.com/product/6106) ($8.95 plus cell) | USB-C and DC input, load sharing, 5 V 1 A rated. Manufacturer warns of startup stalls above 200 mA instantaneous load. Test cold startup separately. |

### Comparison at the measured draw, 2026-12-31

Hours assume the idle average of 1.45 W (F-030), 3.7 V nominal and 85 % usable energy. None of these
has been tested with the scanner. Prices are from the product pages that day, before shipping.

| Option | Price | Estimated time | Charge while running | Main concern |
| --- | --- | --- | --- | --- |
| A151, in use now | $5.95 | 26 min (31 measured idle) | No | 300 mA limit against 0.33 A seen |
| PowerBoost 1000C + [2000 mAh cell](https://www.adafruit.com/product/2011) | $32.45 | 4.3 h | Yes, stated without interruption | Solder the USB jack. Micro-USB input |
| 6106 board + 2000 mAh cell | $21.45 | 4.3 h | Yes, power path | Maker warns the 5 V output stalls starting above 200 mA |
| [Voltaic V25](https://voltaicsystems.com/v25/) | $45.00 | about 14 h | Listed, no detail | 230 g, 80 × 82 × 24 mm: bench use, not a handle |

The PowerBoost charges at 1 A, so the 1200 mAh cell (500 mA maximum) must not be used with it. The
2000 mAh cell allows up to 2 A. Leaving the A151 also loses the battery reading on GPIO8 unless a
divider is wired.

## Measurement protocol

1. Put an inline USB-C energy meter such as [Adafruit 6272](https://www.adafruit.com/product/6272) between the USB supply and the assembled Atom. Measure the entire scanner with LCD, reader and Wi-Fi. Keep the meter out of the production bill of materials.
2. Record elapsed time and change in Wh for idle, dimmed, trigger held, active uploads and a representative mixed session. Note firmware ID, brightness, network state, scan count, screen behavior and resets. Repeat at least one run.
3. Use the [offline calculator](bench/battery.html) by opening the file locally. Average watts = Wh × 60 / elapsed minutes. Usable Wh ≈ nominal volts × mAh / 1000 × usable fraction. Runtime minutes ≈ 60 × usable Wh / average watts. At 85% assumed usable energy the A151 yields about 38 minutes at 200 mA or 25 minutes at 300 mA on 5 V. Neither is measured. At 300 mA the output is already at its rating.
4. Test the actual candidate on repeated cold starts and Wi-Fi plus reader bursts. A USB meter may miss short dips. Check the boot history, delivery IDs, drops and reader faults. Do not infer adequate peak current from average energy. Verify charging transitions before considering a dock. Do not treat this as approval for unattended charging.

Open checks include battery operation with the LCD, idle consumption, cold-start reliability, a longer timed physical burst, physical power loss during writes and acknowledgments, live service integration and enclosure fit.
