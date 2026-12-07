# 001: amplifier noise

- Hypothesis: H-2 in `../FINDINGS.md`
- Date:
- Build (from the `boot` telemetry line):

## Prediction

If H-2 holds, with the fix there is no noise at idle, across reboots, or in download mode, and
every `{"t":"amp","on":true}` line is followed within about a second by `"on":false`.

Refuted if noise is heard while the last amp line says off. Repeating `cue` lines during a noise
would point to a cue loop.

## The one change

Amplifier off at boot and powered only during a cue.

## Steps

1. Flash, then capture from reset for 10 minutes with the device idle.
2. Send `!reboot` five times, 20 seconds apart.
3. Send `!cue <name>` for several cues, 3 seconds apart.
4. Reset into download mode with `espflash board-info --before usb-reset`.

A person listens throughout and reports: any noise outside a cue, and whether each cue sounded
whole rather than clipped.

## Evidence

## Verdict
