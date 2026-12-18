# 001: amplifier noise

- Hypothesis: H-2 in `../FINDINGS.md`
- Date: 2026-12-07
- Build (from the `boot` telemetry line): `fbc6f1f5e8d4`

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

Partial run (steps 1 and 2 not yet done): one 40-second capture from reset, two `!cue` commands,
then two resets into download mode for flash reads.

```
speaker: amplifier off at boot = true
TLM {"t":"cue","cue":"DockTick","ms":25461}
TLM {"t":"amp","on":true,"ms":25477}
TLM {"t":"amp","on":false,"ms":25593}
TLM {"t":"cue","cue":"AscendingPairSuccess","ms":29439}
TLM {"t":"amp","on":true,"ms":29455}
TLM {"t":"amp","on":false,"ms":29689}
```

The log shows the amplifier behaving as designed. Whether anything was audible: no report yet.

## Verdict

Open until a person reports what they heard.
