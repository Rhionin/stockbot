# Offline scan storage

All ESP32-S3 targets store the scan queue on the `littlefs` partition in the
committed 8 MB OTA table (offset `0x620000`, size `0x100000`). Pairing and
diagnostics remain in NVS. Routine flashing must preserve both data partitions.

The firmware formats the partition when no filesystem starts on it: when it is
erased, or when it holds only another firmware's leftovers (`firmware/FINDINGS.md`,
F-005). A partition with a LittleFS superblock in its first two blocks is never
formatted, even if it cannot mount. The scanner then continues setup and
diagnostics, but refuses scans with “Couldn't save scan”.
Queue corruption is logged without barcode contents; an invalid snapshot starts
an empty queue. A leftover temporary snapshot is ignored after reboot.

Each accepted scan is committed before success feedback or network transmission.
Snapshots use the SBR1 codec, checked writes, a checked final length, file sync,
and an atomic rename within LittleFS. Failed writes preserve the last committed
queue. An acknowledgment that cannot be persisted retains its original scan ID
for an idempotent retry. Factory reset clears the durable queue before pairing.

## Physical acceptance still required

1. Record the commit and CI run; flash the matching bootloader, OTA table and ELF
   with `--flash-size 8mb --before usb-reset`. Confirm the current COM port.
2. Disable Wi-Fi, make five distinct scans, and record their order.
3. Reboot, reconnect, and confirm all five arrive in order, once each.
4. Repeat with a power disconnect while scans are queued.
5. Confirm “Saved scans sent” after the queue drains; reboot again and confirm
   none of the acknowledged scans reappear.
6. Confirm factory reset clears queued scans before pairing to another household.

Host failure injection covers interrupted writes and reboot reconstruction. These
tests and CI builds do not establish physical power-loss durability or flash wear.
