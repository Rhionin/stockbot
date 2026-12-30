# 026: the Atom on its battery base with scans

## Question

Does the base carry a grocery session: 100 scans in 30 minutes, with nobody present?

## Setup

Build `2ca4a83768fc`, bench server. Charge to green with the switch OFF. Arm over USB with
`!load 100 18 <test barcode>`, then unplug and switch ON. The load starts 30 s after that power-on:
every 18 s it holds the trigger for 2 s and injects one scan. It runs once; a restart ends it.

Recorded: server receipts, the heartbeat's battery percentage once a minute, and the boot record's
lowest millivolts after plugging back in.

Injected scans light the reader as a real hold does but do not decode anything.

## Prediction

100 receipts, one boot, no brownout code. F-028 gave about 31 minutes idle, so the margin is small and
the run may end before scan 100. Falsified as a viable pack if it restarts or dies before 30 minutes
in both of two runs.

## Before the run

Over USB, 2026-12-30, about 40 minutes after the run of experiment 023 ended:

| Check | Result |
| --- | --- |
| Battery reading | 3.58 to 3.60 V (12 to 14 %), slowly rising. Not compared with a meter |
| Heartbeat | Server stored a battery percentage of 14 |
| Arm, software restart, cancel | Armed, did not start on the restart, cancelled |
| Old boot records | Still load, with 0 for the voltage |

A load starting on a power-on has not been seen on the device yet.

## Evidence

## Verdict
