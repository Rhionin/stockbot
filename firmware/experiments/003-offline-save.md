# 003: saving scans while offline

- Hypothesis: with storage mounted (F-007), offline scans are saved and later delivered
- Date: 2026-12-07
- Build (from the `boot` telemetry line): `3e5039961036`, then `c58b8dc40ee2` and `71ab637ff400`

## Prediction

Five scans with Wi-Fi off raise the `queue` line to 5, it is still 5 after a restart, and it falls
to 0 after reconnecting. Any `scan_refused` refutes it.

## The one change

None on the first run. After it failed: sync the snapshot file before checking its size.

## Steps

`stockbot.ps1 Monitor` with `!wifi off`, five `!scan` commands using in-store test codes, then
`!reboot`. No person needed.

## Evidence

First run (`offline.log`, `3e5039961036`), all five scans:

```
TLM {"t":"event",...,"code":"scan_refused",...}
TLM {"t":"event",...,"code":"storage_write_failed",...}
TLM {"t":"queue","waiting":0}
```

The filesystem component's `fstat` reads the size with `lfs_stat`, which is the size last synced.

After the change (`c58b8dc40ee2`):

```
TLM {"t":"queue","waiting":5}        before the restart
TLM {"t":"queue","waiting":5}        after the restart
TLM {"t":"queue","waiting":0}        about 9 s after joining Wi-Fi
```

Repeated on `71ab637ff400` (`soak.log`) with the same result.

## Verdict

First run refuted the hypothesis (F-008). With the fix it is confirmed (F-010). The queue only
drops an entry after the server answers for it; whether the server accepted or rejected each test
code was not checked from the device.
