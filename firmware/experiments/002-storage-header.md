# 002: why the storage partition will not mount

- Hypothesis: H-1, "the partition holds foreign data, so it is never formatted"
- Date: 2026-12-07
- Build (from the `boot` telemetry line): `fbc6f1f5e8d4`

## Prediction

Blocks 0 and 1 hold no `littlefs` superblock and no Stockbot queue record (`SBR1`) is anywhere in
the partition. A superblock in block 0 or 1 would refute it.

## The one change

None: read-only.

## Steps

```powershell
espflash read-flash --port COM4 --before usb-reset 0x620000 0x100000 littlefs-full.bin
```

No person needed.

## Evidence

Boot log before the read:

```
E esp_littlefs: lfs.c:1383:error: Corrupted dir pair at {0x0, 0x1}
E esp_littlefs: mount failed,  (-84)
TLM {"t":"event",...,"code":"storage_mount_refused",...}
```

The read completed: 1,048,576 bytes, SHA-256
`b85f56c0ccc59d0f1a2203f1310f76235e2a127c180ceec5c798639c5e5f72d3`. It is kept off the repository
in `%LOCALAPPDATA%\Stockbot\bench\2026-12-07\`.

- Blocks 0 and 1: all `0xFF`.
- Non-blank blocks: 33 and 34 only, of 256.
- Both hold a LittleFS 2.0 superblock for a 446-block filesystem, with entries `boot.py` and
  `main.py`: MicroPython firmware's filesystem, starting at flash address `0x641000`.
- No `SBR1` anywhere.

## Verdict

Confirmed (F-005). The fix, `storage_policy.rs`, formats when no superblock is in the first two
blocks. It is built and host-tested but not yet flashed: it needs the owner's approval, and then a
run showing `storage_formatted_foreign` once and `"storage":"mounted"` on the next boot.
