# 005: brownouts and Wi-Fi transmit power

- Hypothesis: capping Wi-Fi transmit power leaves enough headroom for the reader
- Date: 2026-12-07
- Build (from the `boot` telemetry line): test build of `c58b8dc40ee2`, then `71ab637ff400`

## Prediction

With the 5 V output on and the reader decoding, the restart run of 004 produces no brownout.

## The one change

`CONFIG_ESP_PHY_MAX_WIFI_TX_POWER=11` (was the ESP-IDF default, 20).

## Steps

As 004, then a soak on the committed build: five offline scans and 20 restarts.

## Evidence

| Run | Boots | Brownouts |
|---|---|---|
| `txpower.log` | 13 | 0 |
| `soak.log`, `71ab637ff400` | 21 | 0 |

## Verdict

Confirmed (F-009). Limits: one board, one USB port, access point close by (about -20 dBm). Range at
11 dBm is untested, battery-only power is untested, and the setting also applies to AtomS3 builds.
