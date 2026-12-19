# 014: what the brownouts interrupt

- Hypothesis: none yet for the load. H-7 (the cue) is also tested, because this run is muted.
- Date: written 2026-12-08, before the run
- Build: experiment 013's, plus the activity note (`brownout_log`) and the sound changes
- Server: local TLS

## Prediction

The owner scans unplugged, as in experiment 011, with the stick muted. `!tlm` afterwards lists one
entry per brownout.

- **The record works:** about as many entries as the server's `reset_brownout` events. If it is empty,
  RTC memory does not survive a real brownout and the note needs another home.
- **H-7:** the amplifier stays off when muted. 3 or more brownouts refute the cue as a needed part.
- **Which load:** whatever most entries have in common is the next thing to take away. Mostly
  `request`: the radio sending. Mostly `joining`: Wi-Fi coming up after a restart. Mostly `reader`
  alone: the reader.

## Steps

Owner: unplug, scan for about 3 minutes, plug back in. Then read the server's events first, and
`!tlm` after.

## Evidence

2026-12-08, `bench-exp014/tlm.log`: 13 entries for 14 brownout restarts (boots 475 to 488, from the
server's events and the stick's boot records); one was not captured. All 13 had the cable out, the
amplifier off and the reader **not** decoding. Battery 3.77 to 3.87 V.

| At the brownout | Count |
|---|---|
| Wi-Fi joining after a restart (2.4 to 4.3 s uptime) | 6 |
| A request in flight (2 on a new connection, 3 on the kept one) | 5 |
| Connected, with none of the noted activities | 2 |

14 scans were received, with no gap in any boot's numbering.

## Verdict

- The record works across real brownouts.
- H-7 refuted: neither the amplifier nor a decoding reader is needed (F-021). The reader unit stays
  powered when not decoding (F-012), so this does not clear its standing draw.
- 11 of 13 interrupted Wi-Fi work. Nearly half were the join after a restart, so one brownout tends to
  cause the next. Next: lower the Wi-Fi transmit power again (P-2 lowered it once and brownouts became
  rarer).
