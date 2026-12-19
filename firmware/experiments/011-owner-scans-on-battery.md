# 011: the owner scanning on battery

- Hypothesis: none. An observation of real use with the bench server recording.
- Date: 2026-12-08
- Build: experiment 010's (local TLS)

## Steps

The owner unplugged the stick, scanned products by holding the button for a few minutes, then plugged
it back in. No serial log. Restart reasons come from the diagnostics the stick uploaded, scans from
the server's receipts, and the restart count from the sequence number in the boot id.

## Evidence

- 12 restarts between about 20:57 and 20:59: **10 `reset_brownout`**, 2 `reset_power_on`.
- 16 scans received, with no gap in any boot's scan numbering: every scan the stick recorded arrived.
  A press that restarted the stick before the scan was recorded would not show.
- The TLS proxy logged 3 connections that ended during the handshake.
- The owner saw "a few" brownouts.

## What it does and does not show

The same build and server gave no brownout in 90 reads while plugged into the PC (experiment 010).
This session differed in power (battery only), reading (button held) and handling, so it does not say
which one matters. Next: experiment 012 changes only the power.
