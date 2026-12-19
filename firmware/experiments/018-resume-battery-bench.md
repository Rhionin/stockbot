# 018: Resume the reader power test

- Date: 2026-12-15 local time.
- Running identity: `74b4f7e71782-dirty`, reported by the device. The exact local diff used to build it has not been verified.
- The existing isolated bench server and TLS proxy were restarted. The 113 previously queued scans drained to the bench server. The queue later reported zero.
- The simulated trigger was set to six seconds every 40 seconds. The first battery run was stopped early because the scanner and screen appeared to restart and the bench server had no new receipts. Device boot records showed the same boot persisted throughout that run. The symptoms alone did not establish a brownout.
- A USB follow-up initially identified a non-product code. After a product was positioned, the reader reported product detections roughly every half second while the label remained in view. Detections are not the same as accepted or delivered scans.
- The device then repeatedly reported brownouts on USB. One recorded state before reset had reader power on during Wi-Fi association. Another had the reader and its supply on while no request or association was reported. These snapshots do not prove the electrical cause.
- `!press off` was acknowledged, and the owner powered the device off. The last captured queue count before the USB loop was zero; the subsequent log showed one waiting scan. Preserve that record.
- The full 40-minute battery test, 60-delivery target and grocery acceptance test remain unverified. The last tested build is not established as safe for unattended operation.

Private captures are in the worktree as `stockbot-serial-20261215-212443.log`, `stockbot-serial-20261215-212856.log`, `stockbot-serial-20261215-213326.log` and `stockbot-serial-20261215-213429.log`. Do not publish raw captures or database snapshots.

## Initial association guard candidate

- The candidate delays switching reader power on while Wi-Fi is initially joining, for at most 15 seconds. The limit preserves offline use. It also waits for a request in flight as before.
- Built locally with the bench TLS certificate. ELF SHA-256 `45785233ba466b08f1ffdec7d4f4f446fca45d26df429cb422a4312f88d65d12`. Flash succeeded to COM4 with the generated bootloader and existing 8 MB partition table. The boot record still uses the non-unique `74b4f7e71782-dirty` label.
- The candidate had no recorded restart in a 60-second USB capture. This alone does not establish USB stability.
- An abbreviated battery run delivered no new receipts. On reconnect, persistent records showed multiple brownouts. Several last activity snapshots reported battery power, reader and supply on, no association or request, and uptime near 40 seconds. Battery readings are prior samples, not measurements at reset. The association guard did not resolve the battery failure.
- Simulated presses were disabled after the run. The queue reported zero. Captures `stockbot-serial-20261215-213901.log`, `stockbot-serial-20261215-214016.log`, and `stockbot-serial-20261215-214650.log` are private.

## USB power-bank observation

- On 2026-12-16 the owner connected a power bank and positioned a product barcode. The unit used its USB hands-free behavior. The reader beeped repeatedly with the stationary barcode. The owner observed a steady ready screen during their observation.
- The isolated server received two separate scan IDs during the observation. Both were generated on boot b784. A later persistent record identified b785 as a brownout reset; the last prior activity snapshot had USB and reader power present, after approximately 251 seconds of uptime. After that, the device remained up approximately 146 seconds before reconnection to the PC reset it. The precise moment of the transition to the power bank was not instrumented, so do not attribute the brownout to a particular supply without a controlled repeat.
- The server count and screen observation do not prove uninterrupted operation across the entire test. The two scan IDs also do not alone establish what caused the second accepted scan. The test did not match battery button-triggered mode.
- The private follow-up capture is `stockbot-serial-20261216-100933.log`. Queue reported zero after reconnection.

## Controlled power-bank idle repeat

- The barcode was out of view. The baseline was boot b786, captured before switching from PC to the power bank. After at least two minutes and reconnection, persistent telemetry included two subsequent brownout boots, b788 and b789, followed by the USB reset used for capture. The reader remained attached and the device used USB hands-free mode.
- This power bank did not prevent brownouts in the observed setup. The test does not establish whether the supply, cable, reader load or board power path was responsible. The queue was empty at capture.
- Private captures: `stockbot-serial-20261216-101048.log` and `stockbot-serial-20261216-101727.log`.

## Reader disconnected on PC USB

- The owner unplugged the U173 Grove cable. A 120-second serial capture on PC USB showed no live reset events, and the same boot uptime advanced through the capture. This is a short observation, not proof of long-term stability. The reader was absent, so scanning was not tested.
- Private capture: `stockbot-serial-20261216-101837.log`. A same-supply comparison with the reader attached remains to be run.

## Reader reattached on PC USB

- After the previous disconnected capture, the owner reconnected the Grove cable. At the beginning of the next serial capture, persistent records showed a new brownout boot b791 following the previously observed b790. The capture then began on b792 after a USB reset. The brownout occurred between the captures. Its exact relationship to reconnecting the Grove cable was not observed.
- During the following 120-second capture, there were no new live brownout events. The U173 initialized successfully. This single short comparison does not establish long-term stability or prove that plugging in the reader caused the earlier brownout.
- Private capture: `stockbot-serial-20261216-110135.log`.

## Stationary barcode follow-up

- The owner presented the same baking-powder barcode steadily and then moved it away. The isolated server received five new scan IDs for one barcode at approximately two- to three-second intervals during the reported presentation. These are distinct accepted records, not retries of the same scan ID.
- The serial capture ended before the presentation, so reader sightings, device cue timing and the reason for the repeated acceptances are not yet established. A synchronized repeat is needed before changing the duplicate filter. The intended behavior is one accepted scan for a stationary product while still allowing distinct identical products to be scanned in succession.
- A synchronized repeat on 2026-12-16 captured repeated product readings with intervals mostly under one second, but with gaps of 1.066, 1.136 and 1.092 seconds. The current one-second absence filter admitted further scan cues at those gaps while the owner held the same barcode steady. The log then recorded multiple brownout resets on PC USB. Private capture: `stockbot-serial-20261216-112744.log`. A longer timeout alone conflicts with the one-product-per-second goal for identical items. The reader does not expose a verified physical-removal signal.
