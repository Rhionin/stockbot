# 029: the reader's idle sleep

## Question

Does the reader engine's idle sleep cut the idle draw, and does the button still read afterwards?

## Setup

Same meter, base and build as experiment 028, reader plugged back in. The owner scans the guide's
"enable idle sleep" code (21614301) with the reader itself. The setting stays in the reader.
"Disable" (21614300) undoes it. Then: one real barcode read after at least a minute idle, and the
meter's totals over 10 minutes without touching the button.

## Prediction

The idle average drops from 1447 mW to under 1000 mW, and a held button still reads, possibly after
a short delay. Falsified if the average stays above 1300 mW (the code was not taken, or the engine is
not the one the guide covers) or if the button no longer reads.

## Evidence

2026-12-31. Scanning 21614301 gave a two-tone beep (low, high) not heard before. A real product then
read as before.

| State | Interval | Energy, charge | Average |
| --- | --- | --- | --- |
| After the code, untouched, no power cycle | 9 min | 224 mWh, 44 mAh | 1430 mW, 281 mA |

After a power cycle the live reading was 0.31 A, 1.61 W (one photo), so a restart did not start it
sleeping either.

### Why it may stay awake

The guide says the engine sleeps only when idle in its button, continuous or pulse reading modes,
not in motion-sensing mode. In the unit's
[bridge firmware](https://github.com/m5stack/M5Unit-QRCode-Internal-FW) (`code/qrcode/Core/Src/main.c`):

- The first I2C access after power-on makes the bridge send the engine motion-sensing mode
  (`21 61 41 05`). Writing 1 to `0x0030` then sends button mode (`21 61 41 00`).
- The bridge never checks the engine's reply, and `0x0030` reads back what was written, not the
  engine's mode. A command sent before the engine has started could be lost unnoticed.
- I2C reads send the engine nothing, so the Atom's idle polling should not wake it.

These bytes are the same as the guide's setup codes, which supports the guide applying to this
engine. That the engine is in the wrong mode is a guess, not a measurement.

### Next step, no firmware change

Scan the guide's button-mode code (21614100) once the scanner has been running for a minute, then
leave it idle. Prediction: the live current falls below 0.20 A within a minute. If it does, the mode
command is being lost at start-up and the firmware should send it again later. If it stays near
0.28 A, the mode is not the reason.

Result: the owner scanned 21614100 and read roughly 0.3 A a minute later (live reading, no photo).

## Verdict

Falsified. Neither the sleep code, a restart nor the button-mode code lowered the idle draw, and the
button still reads. Why the engine draws about 150 mA idle against the guide's 30 mA standby is not
known. No more setup codes: with this unit the idle draw goes away only if its 5 V is switched off,
which the Atom cannot do by itself. The reader was left with idle sleep enabled; 21614300 undoes it.
