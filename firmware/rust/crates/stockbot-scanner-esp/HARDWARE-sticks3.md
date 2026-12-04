# M5StickS3 hardware facts

Read from M5Stack's public M5Unified and M5GFX sources on 2026-11-24, for the driver tickets #741 to #745. "Verbatim" means a value or code excerpt read from the named file. "Summarised" means read from a summary of the source, so check it on the bench before relying on it. Source names are paths in the master branch of <https://github.com/m5stack/M5Unified> and <https://github.com/m5stack/M5GFX>.

The source-derived pin and register details below still need board verification unless marked as bench-confirmed in the final section.

## Internal I2C bus (used by #741)

| Fact | Value | Source | Read as |
|---|---|---|---|
| Internal SDA / SCL | GPIO47 / GPIO48 | M5Unified `src/M5Unified.inl`, `_pin_table_i2c_ex_in`: `{ board_M5StickS3, GPIO_NUM_48, GPIO_NUM_47, GPIO_NUM_10, GPIO_NUM_9 }`, column order "In SCL,SDA, EX SCL,SDA" | verbatim |
| Internal port, PMIC speed | I2C1, 100 kHz | M5GFX `generated/esp32s3_board_data.hpp`: `internal_i2c_port = 1`, pmic `i2c_freq = 100000` | verbatim |
| External Grove SCL / SDA | GPIO10 / GPIO9, I2C port 0 | same table row as above | verbatim. The old C++ map said GPIO2/GPIO1; that is wrong for the StickS3 (those are the AtomS3 Grove pins). Grove 5 V comes from the M5PM1 boost |

## M5PM1 power chip (used by #741)

Sources: M5Unified `src/utility/power/M5PM1_Class.inl` and `.hpp`, M5GFX `pmic_ops.hpp`. Registers have 8-bit addresses; 16-bit values are little endian (low byte first). All rows are verbatim unless noted.

| Fact | Value |
|---|---|
| I2C address | `0x6E` |
| `DEVICE_ID` | `0x00`; M5GFX expects `0x2050` |
| `PWR_SRC` | `0x04`; bit0 5V VIN valid, bit1 5VINOUT valid (0 while the boost is on), bit2 VBAT node valid |
| `PWR_CFG` | `0x06`; bit0 CHG_EN, bit1 DCDC_EN, bit2 LDO_EN, bit3 BOOST_EN (the 5 V Grove output), bit4 LED_EN |
| `I2C_CFG` | `0x09`; write `0x00` to disable I2C idle sleep |
| `WDT_CNT` | `0x0A`; write `0x00` to disable the watchdog |
| `SYS_CMD` | `0x0C`; `0xA1` shuts down |
| `GPIO_MODE` | `0x10`; 1 = output |
| `GPIO_OUT` | `0x11`; output level per bit |
| `GPIO_IN` | `0x12`; input level per bit |
| `GPIO_DRV` | `0x13`; 0 = push-pull |
| `GPIO_FUNC0` | `0x16`; a cleared bit is the plain GPIO function, for GPIO0..3 as M5Unified uses it |
| `VBAT_L` | `0x22`; u16 LE millivolts; 0 means the read failed or there is no battery |
| `VIN_L` | `0x24`; u16 LE millivolts (USB 5 V input) |
| `5VOUT_L` | `0x26`; u16 LE millivolts |
| PM1 GPIO0 | Input carrying the charge state. M5Unified `Power_Class::begin` does `setGPIOFunction(gpio0, gpio); setGPIOMode(gpio0, input)`, and its charge-state table says `board_M5StickS3: // PM1 G0`. **The polarity is UNVERIFIED**; the driver assumes active low (`CHARGE_PIN_ACTIVE_LOW`) |
| PM1 GPIO2 | LCD power. M5GFX `pmic_ops::sticks3_power_on` writes `I2C_CFG` = 0, then for bit `0x04`: FUNC0 off, MODE on, DRV off, OUT on (drives it high) |
| PM1 GPIO3 | Speaker amplifier enable (M5Unified `_begin`, "PA Control"): for bit `0x08`, FUNC0 off, MODE on, DRV off, OUT off. It boots low; the speaker ticket #744 drives it high |
| Charge status register | None. M5Unified's `M5PM1_Class::isCharging` is a permanent stub that returns false |
| Battery percent | `level = (mv - 3300) * 100 / (4150 - 3350)`, clamped to 0..100; `mv <= 0` means unknown. **Summarised**, not verbatim. The 3300 versus 3350 mismatch is copied as read, not "fixed" |

## U173 barcode reader (used by #743)

Source: M5Stack's official library <https://github.com/m5stack/M5Unit-QRCode> and its I2C protocol sheet V2 (2023-09-07), read from the library and a summary of the sheet. **Corrects the register table in ticket #743**, which came from deleted, never-run C++. Nothing here has been checked on a real reader.

| Fact | Value |
|---|---|
| I2C address / speed | `0x21`, 100 kHz, on the Grove bus (I2C port 0, SDA GPIO9, SCL GPIO10) |
| Register address | 16 bits, sent **low byte first**; a read is a write of the 2 address bytes, then a read |
| `0x0000` | W/R trigger, only effective in manual trigger mode: 1 starts continuous decoding, 0 stops |
| `0x0010` | R/W status: 0 not ready, 1 data good, 2 need to read again. Resets after the data is read, or when 0 is written |
| `0x0020` | R length, 2 bytes little endian |
| `0x0030` | W/R **trigger mode**: 0 auto (default), 1 manual. It is not a symbology register |
| `0x0040` | R the unit's own button: 0 pressed, 1 not pressed |
| `0x00FE` | R firmware version, 1 byte (the sheet's row label says `0x00F0`; the library uses `0x00FE`) |
| `0x00FF` | R/W I2C address |
| `0x1000` to `0x11FF` | R barcode data, at most 512 bytes |
| Start-up | the library waits 10 ms after bus start before talking to the unit |
| Symbologies | **No register** for 1D-only or QR-disable. `enable_1d_only` is a logged no-op; the core barcode classifier drops QR codes in software |

The firmware puts the unit in manual trigger mode and writes `0x0000` from `set_continuous_mode`, so it decodes only while docked or while the trigger button is held.

**UART variant (`sticks3_u173_uart`), not built.** From the library: 115200 8N1; handshake `23 61 41` answered by `24 61 41`; manual mode `21 61 41 00`; auto mode `21 61 41 05`; trigger on `32 75 01`, trigger off `32 75 02`; any other frame is barcode text. Which Grove pin is RX and which is TX is not known, so that target keeps the serial stand-in.

## Display (for the display ticket)

All summarised from M5GFX board data unless the source file says otherwise; verify on the bench.

| Fact | Value |
|---|---|
| Panel | ST7789V2, 135x240, offset_x 52, offset_y 40, invert on |
| SPI | SPI3_HOST, 40 MHz write, 3-wire |
| Pins | SCLK GPIO40, MOSI GPIO39, CS GPIO41, DC GPIO45, RST GPIO21 |
| Backlight | PWM on GPIO38 (freq 256, channel 7, offset 16) |
| Panel power | PM1 GPIO2 high (see above) |

Source: M5GFX `src/M5GFX.cpp` and `generated/esp32s3_board_data.hpp`.

What `src/display_sticks3.rs` (#742) uses: `mipidsi` 0.9.0 with the ST7789 model, display size 135x240, offset 52/40, inverted colours, SPI3 at 40 MHz write only (mode 0, no MISO), and `Rotation::Deg90` for the 240x135 landscape screens drawn by `stockbot_scanner_core::screen`. The backlight is LEDC timer 0 and channel 0 at 1 kHz with 8-bit duty (255 for 100 %, 51 for 20 %). The M5GFX backlight offset of 16 and frequency of 256 are not copied.

**Unverified on the bench:** the rotation direction (`Deg90` against `Deg270`), the colour order (RGB assumed), SPI mode 0, whether the offsets 52/40 land on the visible area after rotation, and the backlight polarity. The README's first-bench-flash step 9 says what to look at and which constant to change. The panel starts on its first draw, after the M5PM1 driver has switched the LCD power on, because the controller calls `display.begin()` before `power.begin()`.

## Buttons (used by #744, part 1)

| Fact | Value | Read as |
|---|---|---|
| BtnA / BtnB | GPIO11 / GPIO12, active low | pins verbatim from M5Unified `src/M5Unified.inl`; the button `update` code is **summarised** |

`src/buttons_sticks3.rs` reads both as plain inputs with the internal pull-up on (harmless beside an external pull-up, and it helps if the board has none), pressed when the pin reads low. `stockbot_scanner_core::buttons` debounces them (20 ms) and turns the edges into controller calls: BtnA is the trigger, BtnB is the mode button. Unverified on the bench: whether the pins read low when pressed.

## Speaker and microphone (used by #744, part 2)

Read verbatim from M5Unified `src/M5Unified.inl` (master, commit `96576a1`, 2026-11-06) on 2026-11-25: the `board_M5StickS3` case of the speaker config and `_speaker_enabled_cb_sticks3`.

| Fact | Value | Read as |
|---|---|---|
| Codec | ES8311 at I2C `0x18` (`es8311_i2c_addr0`) on the internal bus | verbatim |
| Speaker I2S | `I2S_NUM_0`: MCK GPIO18, BCK GPIO17, WS GPIO15, DOUT GPIO14 | verbatim |
| Format | `sample_rate = 22050`, `stereo = true`, 16-bit samples, `magnification = 1` | verbatim |
| Amplifier enable | PM1 GPIO3 high: `In_I2C.bitOn(m5pm1_i2c_addr, 0x11, 0b00001000)` | verbatim |
| Codec enable sequence | `00=80, 01=B5, 02=18, 0D=01, 12=00, 13=10, 32=BF, 37=08` (register=value, hex), written after the amplifier | verbatim |
| Codec clock | `01=B5` takes MCLK from BCLK and `02=18` multiplies it by 8, so 16-bit stereo gives the codec 256 × the sample rate | M5Unified's register comments |
| Tone wave | 16-step sine `{177, 219, 246, 255, 246, 219, 177, 128, 79, 37, 10, 1, 10, 37, 79, 128}`, master volume 64/255 | verbatim, `Speaker_Class.inl` / `.hpp` |
| Microphone | I2S1, DIN GPIO16 | summarised, not used |

`src/speaker_sticks3.rs` uses exactly that I2S format. The core `ToneSequencer` (`stockbot_scanner_core::tone`) makes the samples; the I2S DMA buffer is sized to hold the longest cue (420 ms), so a cue plays out even if the main loop stalls on a network call. The codec and amplifier start on the first cue, after the M5PM1 driver has set GPIO3 up as an output.

## IMU (used by #744, part 2)

| Fact | Value | Read as |
|---|---|---|
| Sensor | Bosch BMI270 on the internal bus. M5Unified `IMU_Class.inl`: "StickS3 BMI270 : X=+Y, Y=-X, Z=+Z" | verbatim |
| Address | M5Unified tries `0x69`, then `0x68` | verbatim |
| Start-up | chip id `0x24`; soft reset `7E=B6`, wait 2 ms; `7C=00`; `59=00`; upload the 8 KiB config to `5E` in bursts, each after its word offset in `5B`/`5C`; `59=01`; poll `21` until its low nibble is 1 | verbatim, M5Unified `BMI270_Class.inl` and Bosch `BMI270_SensorAPI` v2.86.1 `bmi2.c` |
| Config file | Bosch `bmi270_config_file[]`, 8192 bytes, BSD-3-Clause; M5Unified ships the same bytes | verbatim, compared byte for byte |
| Accelerometer | `7D=04` (accelerometer only), range `41=02` (±8 g, 4096 LSB/g); data at `0C`, three i16 little endian | Bosch `bmi2_defs.h` |

The firmware reads it every 20 ms and the controller turns the docked hands-free reader off while `|‖a‖ − 1 g| ≥ 0.08 g` (the old C++ threshold), plus 0.5 s. Unverified on the bench: the address, that the config load succeeds, and that 0.08 g suits a real dock.

## StickS3 bench findings

On the Windows StickS3 bench, the `sticks3_u173` release built with Python 3.11 and the pinned ESP-IDF toolchain. The board appeared as COM3 normally and COM4 in download mode, so confirm the port after entering download mode. The working flash used `--flash-size 8mb`, `--before usb-reset`, the generated ESP-IDF bootloader, and the committed OTA partition table. Without the explicit 8 MB setting, the bootloader reported 4 MB and rejected that partition table.

The first boot with the corrected flash size ran the firmware but left the display blank. After M5PM1 initialization was retried up to three times, the setup screen appeared. M5Stack documents that the first transfer after idle can be NACKed; the exact cause of the blank screen has not been isolated. Earlier at-rest/motion pause and hands-free behavior worked on the bench; an undocked scan did not complete. A scan made while Wi-Fi was unavailable later reached the web app, while the device still showed “Saved offline” and zero waiting. The firmware now changes that display to “Saved scans sent” when it acknowledges the last buffered scan.

An older scan was missing after a battery power cycle, but the reset reason was not recorded at the time. Do not infer a brownout from that observation. The offline scan ring is still RAM-only; #469 must make it durable across restart. This PR's diagnostics journal is separate: reset reason and selected I2C, IMU, and display faults are stored in the existing ESP-IDF NVS partition, with a 16-event local cap, and are sent in batches of four heartbeats. The server retains at most 100 per device and displays the newest five. It records no barcode, scan id, Wi-Fi credential, or free-form error text.

Remaining hardware checks for diagnostics: verify the reported reset reason across controlled software reset, USB reset, and battery disconnect; confirm diagnostics remain queued while the PC/Wi-Fi is unavailable and arrive once reconnected; induce a recoverable reader or sensor I2C failure and confirm one event appears; and verify the screen's “Saved scans sent” confirmation after reconnect. A reset code identifies the reason reported by ESP-IDF; it does not by itself diagnose the board's power circuitry.
