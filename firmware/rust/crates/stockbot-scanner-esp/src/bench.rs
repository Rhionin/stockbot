//! Bench stand-ins: the USB serial console is the barcode reader and the log is the screen,
//! buzzer, LED and power gauge, until the driver tickets (#741 to #747) replace each one.

use std::io::{BufRead, ErrorKind};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::Duration;

use stockbot_scanner_core::telemetry::{parse_bench_command, BenchCommand};
use stockbot_scanner_core::{
    AudioCue, BacklightLevel, DisplayBands, DisplayHal, FeedbackHal, PowerHal, PowerStatus,
    ScanLine, ScannerHal,
};

const STDIN_THREAD_STACK_BYTES: usize = 8 * 1024;
const STDIN_RETRY_DELAY: Duration = Duration::from_millis(20);

/// Typed lines on the serial console, one barcode (or setup QR text) per line. Lines starting
/// with `!` are bench commands and go to a separate queue, so no barcode reader can issue one.
pub struct SerialScanner {
    lines: Receiver<String>,
}

impl SerialScanner {
    pub fn spawn() -> std::io::Result<(Self, Receiver<BenchCommand>)> {
        let (tx, lines) = mpsc::channel();
        let (command_tx, commands) = mpsc::channel();
        std::thread::Builder::new()
            .name("serial-scanner".to_owned())
            .stack_size(STDIN_THREAD_STACK_BYTES)
            .spawn(move || {
                let stdin = std::io::stdin();
                let mut buf = String::new();
                loop {
                    buf.clear();
                    // With CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG the console read does not block:
                    // it reports "no data" as Ok(0) or WouldBlock, so wait and ask again.
                    match stdin.lock().read_line(&mut buf) {
                        Ok(0) => std::thread::sleep(STDIN_RETRY_DELAY),
                        Ok(_) => {
                            let line = buf.trim();
                            if line.starts_with('!') {
                                let Some(command) = parse_bench_command(line) else {
                                    log::warn!("bench: unknown command");
                                    continue;
                                };
                                if command_tx.send(command).is_err() {
                                    return;
                                }
                            } else if !line.is_empty() && tx.send(line.to_owned()).is_err() {
                                return;
                            }
                        }
                        Err(err)
                            if matches!(
                                err.kind(),
                                ErrorKind::WouldBlock | ErrorKind::Interrupted
                            ) =>
                        {
                            std::thread::sleep(STDIN_RETRY_DELAY);
                        }
                        Err(err) => {
                            log::warn!("serial scanner: read failed: {err}");
                            std::thread::sleep(STDIN_RETRY_DELAY);
                        }
                    }
                }
            })?;
        Ok((Self { lines }, commands))
    }
}

impl ScannerHal for SerialScanner {
    fn begin(&mut self) {
        log::info!("scanner: type a barcode or setup QR text on the serial console, then Enter");
    }

    fn poll(&mut self, now_ms: u64, out: &mut Vec<ScanLine>) {
        loop {
            match self.lines.try_recv() {
                Ok(barcode) => out.push(ScanLine {
                    barcode,
                    timestamp_ms: now_ms,
                }),
                Err(TryRecvError::Empty | TryRecvError::Disconnected) => return,
            }
        }
    }

    fn enable_1d_only(&mut self, enabled: bool) {
        log::info!("scanner: 1D only = {enabled}");
    }

    fn set_continuous_mode(&mut self, enabled: bool) {
        log::info!("scanner: continuous mode = {enabled}");
    }
}

/// Logs the three bands whenever they change. The Symcode AtomS3 target keeps it; the other
/// targets draw on a screen instead.
#[derive(Default)]
#[allow(dead_code)]
pub struct LogDisplay {
    last: Option<DisplayBands>,
}

impl DisplayHal for LogDisplay {
    fn begin(&mut self) {
        log::info!("display: logging screen changes");
    }

    fn render(&mut self, bands: &DisplayBands) {
        if self.last.as_ref() == Some(bands) {
            return;
        }
        #[cfg(not(atom_direct))]
        log::info!(
            "display: [{} | {}] [{} / {}] [{}]",
            bands.band1,
            bands.band1_right,
            bands.band2_line1,
            bands.band2_line2,
            bands.band3
        );
        self.last = Some(bands.clone());
    }

    fn set_backlight(&mut self, level: BacklightLevel) {
        log::debug!("display: backlight {level:?}");
    }
}

/// Logs each cue. The `atoms3lite_symcode_hid` target keeps it; the StickS3 targets play cues on
/// their speaker and the AtomS3 bench target flashes its LED.
#[allow(dead_code)]
pub struct LogFeedback;

impl FeedbackHal for LogFeedback {
    fn begin(&mut self) {}

    fn play(&mut self, cue: AudioCue) {
        log::info!("feedback: {cue:?}");
    }

    fn flash_led_for_scan(&mut self, stock_in: bool) {
        log::info!("feedback: led flash (stock in = {stock_in})");
    }
}

/// Reports a dock-powered device with no battery gauge. This is what the AtomS3 Lite is: it runs
/// from USB, has no battery and cannot switch its Grove 5 V. The StickS3 targets use the M5PM1
/// driver instead.
#[allow(dead_code)]
pub struct FixedPower;

impl PowerHal for FixedPower {
    fn begin(&mut self) {}

    fn read(&self) -> PowerStatus {
        PowerStatus {
            vbus_present: true,
            battery_pct: None,
            charging: false,
        }
    }

    fn set_grove_power(&mut self, enabled: bool) {
        log::info!("power: grove power = {enabled}");
    }

    fn enter_deep_sleep_wake_on_button(&mut self) {
        log::info!("power: deep sleep requested (not built yet)");
    }
}
