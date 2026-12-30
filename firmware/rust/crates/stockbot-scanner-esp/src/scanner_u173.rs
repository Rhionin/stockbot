//! `ScannerHal` for a U173 barcode reader on the Grove port, over I2C (#743, #747).
//!
//! The StickS3 reader starts with its supply verified off.
//!
//! Polling retries setup when power becomes available.
//!
//! The unit has no symbology control, so `enable_1d_only` only logs; ignoring QR codes is done by
//! the core barcode classifier. The reader decodes only while `set_continuous_mode(true)` is in
//! force (docked or trigger button held). The USB serial stand-in stays alongside for bench input.

use stockbot_flash_storage::crumb;
use stockbot_scanner_core::brownout_log;
use esp_idf_svc::hal::delay::FreeRtos;
use stockbot_scanner_core::i2c::I2cBus;
use stockbot_scanner_core::diagnostics::{DiagnosticCode, FaultSignals};
use stockbot_scanner_core::reader_supply::{
    reader_start_radio_busy, starting_with_board, ReaderSupply,
};
use stockbot_scanner_core::u173;
use stockbot_scanner_core::{classify_barcode, OperationalState, ScanLine, ScannerHal};

use crate::bench::SerialScanner;

const SETTLE_MS: u32 = 10;
const RETRY_INTERVAL_MS: u64 = 5_000;
/// Right after power-on the reader needs a moment, so it is asked again quickly.
const WARMUP_RETRY_MS: u64 = 100;
const ERROR_LOG_INTERVAL_MS: u64 = 30_000;

/// Switches the reader's 5 V output; returns whether the write took.
pub type SupplyWrite = Box<dyn FnMut(bool) -> bool>;

pub struct ScannerU173<B: I2cBus> {
    bus: B,
    serial: SerialScanner,
    present: bool,
    /// What the controller last asked for; applied again whenever the reader (re)starts.
    want_decoding: bool,
    requested: bool,
    #[cfg(feature = "atoms3lite_u173_bench")]
    rearm_at: Option<u64>,
    check_mode_at: u64,
    probe_after_ms: u64,
    last_attempt_ms: Option<u64>,
    last_error_log_ms: Option<u64>,
    logged_no_1d_control: bool,
    faults: FaultSignals,
    /// Where the reader's supply can be switched, so it is on only while decoding is wanted
    /// (F-026). Absent on boards that power the reader from USB.
    supply: Option<(ReaderSupply, SupplyWrite)>,
}

impl<B: I2cBus> ScannerU173<B> {
    pub fn new(bus: B, serial: SerialScanner) -> Self {
        Self {
            bus,
            serial,
            present: false,
            want_decoding: false,
            requested: false,
            #[cfg(feature = "atoms3lite_u173_bench")]
            rearm_at: None,
            check_mode_at: 0,
            probe_after_ms: 0,
            last_attempt_ms: None,
            last_error_log_ms: None,
            logged_no_1d_control: false,
            faults: FaultSignals::default(),
            supply: None,
        }
    }

    pub fn attach_supply(&mut self, write: SupplyWrite) {
        self.supply = Some((ReaderSupply::default(), write));
        self.sync_supply(0);
    }

    /// Follows what the controller wants: the output goes on at once and off a moment after.
    fn sync_supply(&mut self, now_ms: u64) {
        let mut wanted = crumb::flag(brownout_log::POWER_SEEN)
            && (self.want_decoding || crumb::flag(brownout_log::USB));
        if crate::MATRIX {
            wanted = matches!(crate::MODE.get(), b'B'..=b'F');
        }
        crumb::set(brownout_log::SUPPLY_WANTED, wanted);
        let radio_busy = reader_start_radio_busy(
            now_ms,
            crumb::flag(brownout_log::JOINING),
            crumb::flag(brownout_log::REQUEST),
        );
        let Some((supply, write)) = self.supply.as_mut() else {
            return;
        };
        if !crumb::flag(brownout_log::SUPPLY_KNOWN) {
            *supply = ReaderSupply::default();
            self.present = false;
        }
        let Some(level) = supply.pending(now_ms, wanted, radio_busy) else {
            return;
        };
        crumb::set(brownout_log::SUPPLY_KNOWN, false);
        self.present = false;
        if !write(level) {
            *supply = ReaderSupply::default();
            self.faults.raise(DiagnosticCode::PowerI2c);
            self.warn_rate_limited(now_ms, "could not switch the reader's supply");
            return;
        }
        supply.applied(now_ms, level);
        // Separate reader power-up from the first I2C transaction in the isolation trial.
        if crate::MATRIX && level {
            self.probe_after_ms = now_ms + 2_000;
        }
        crumb::set(brownout_log::SUPPLY, level);
        crumb::set(brownout_log::SUPPLY_KNOWN, true);
        self.present = false;
        self.last_attempt_ms = None;
        log::info!("scanner: reader supply {} at {now_ms}", if level { "on" } else { "off" });
    }

    fn supply_is_off(&self) -> bool {
        self.supply.as_ref().is_some_and(|(supply, _)| !supply.is_on())
    }

    fn warming_up(&self, now_ms: u64) -> bool {
        self.supply
            .as_ref()
            .map_or_else(
                || starting_with_board(now_ms),
                |(supply, _)| supply.warming_up(now_ms),
            )
    }

    pub fn set_fault_signals(&mut self, faults: FaultSignals) { self.faults = faults; }

    /// Logs at most once per [`ERROR_LOG_INTERVAL_MS`].
    fn warn_rate_limited(&mut self, now_ms: u64, what: &str) {
        let due = self
            .last_error_log_ms
            .is_none_or(|at| now_ms.saturating_sub(at) >= ERROR_LOG_INTERVAL_MS);
        if due {
            self.last_error_log_ms = Some(now_ms);
            log::warn!("scanner: {what}");
        }
    }

    fn drive_reader(&mut self, on: bool) -> Result<(), u173::I2cError> {
        #[cfg(feature = "atoms3lite_u173_bench")]
        {
            // Keep the bridge in manual mode. Switching modes on release can
            // produce a spurious 10-byte result even with nothing in view.
            u173::write_reg(&mut self.bus, u173::REG_TRIGGER, &[u8::from(on)])?;
            log::info!("scanner: manual trigger {on}");
            Ok(())
        }
        #[cfg(not(feature = "atoms3lite_u173_bench"))]
        u173::set_decoding(&mut self.bus, on)
    }

    /// Wakes the reader and puts it in manual trigger mode; marks it present on success. While the
    /// reader is still starting after power-on, a failure is expected and not a fault.
    fn try_begin(&mut self, now_ms: u64) {
        #[cfg(feature = "atoms3lite_u173_bench")]
        { self.rearm_at = None; }
        FreeRtos::delay_ms(SETTLE_MS);
        #[cfg(feature = "atoms3lite_u173_bench")]
        {
            // Give the bridge's first-access mode command time to finish before ours.
            let mut version = [0];
            let _ = u173::read_reg(&mut self.bus, u173::REG_FW_VERSION, &mut version);
            FreeRtos::delay_ms(100);
        }
        let warming = self.warming_up(now_ms);
        match u173::begin(&mut self.bus) {
            Ok(version) => {
                log::info!("scanner: U173 ready at {now_ms} (firmware {version})");
                self.present = true;
                if self.want_decoding && self.drive_reader(true).is_err() {
                    self.faults.raise(DiagnosticCode::ScannerI2c);
                    self.present = false;
                    log::error!("scanner: U173 did not accept the trigger after setup");
                }
            }
            Err(_) if warming => self.present = false,
            Err(_) => {
                self.faults.raise(DiagnosticCode::ScannerI2c);
                self.present = false;
                log::error!("scanner: U173 not found on the Grove I2C bus; will retry");
            }
        }
    }
}

impl<B: I2cBus> ScannerHal for ScannerU173<B> {
    fn begin(&mut self) {
        self.serial.begin();
        // With a switchable supply the reader is set up when it is switched on, not at boot.
        if self.supply.is_none() {
            self.try_begin(0);
        }
    }

    fn poll(&mut self, now_ms: u64, out: &mut Vec<ScanLine>) {
        if !crate::MATRIX { self.serial.poll(now_ms, out); }
        let decode = if crate::MATRIX { matches!(crate::MODE.get(), b'D' | b'E') } else { self.requested };
        #[cfg(feature = "atoms3lite_u173_bench")]
        let rearm = decode && self.rearm_at.is_some_and(|at| now_ms >= at);
        #[cfg(not(feature = "atoms3lite_u173_bench"))]
        let rearm = false;
        if self.want_decoding != decode || rearm {
            #[cfg(feature = "atoms3lite_u173_bench")]
            { self.rearm_at = None; }
            self.want_decoding = decode;
            crumb::set(brownout_log::READER, decode);
            if self.present && self.drive_reader(decode).is_err() {
                self.present = false;
                self.faults.raise(DiagnosticCode::ScannerI2c);
            }
        }
        self.sync_supply(now_ms);
        crate::READY.set(false);
        if !self.present {
            if self.supply_is_off() || now_ms < self.probe_after_ms {
                return;
            }
            let interval = if self.warming_up(now_ms) {
                WARMUP_RETRY_MS
            } else {
                RETRY_INTERVAL_MS
            };
            let due = self
                .last_attempt_ms
                .is_none_or(|at| now_ms.saturating_sub(at) >= interval);
            if !due {
                return;
            }
            self.last_attempt_ms = Some(now_ms);
            self.try_begin(now_ms);
            if !self.present {
                return;
            }
        }
        if crate::MATRIX && now_ms >= self.check_mode_at {
            self.check_mode_at = now_ms + 1000;
            let mut mode = [0xff];
            let expected = if decode { u173::TRIGGER_MODE_AUTO } else { u173::TRIGGER_MODE_MANUAL };
            if u173::read_reg(&mut self.bus, u173::REG_TRIGGER_MODE, &mut mode).is_err()
                || mode[0] != expected {
                self.present = false;
                self.last_attempt_ms = Some(now_ms);
                self.faults.raise(DiagnosticCode::ScannerI2c);
                log::warn!("scanner: trigger mode readback failed");
                return;
            }
        }
        crate::READY.set(true);
        if crate::MATRIX && !decode { return; }
        match u173::poll(&mut self.bus) {
            Ok(Some(barcode)) => {
                // The barcode stays out of the log; the time shows repeated reads, and the kind and
                // length show why one was ignored.
                log::info!(
                    "scanner: read at {now_ms}; kind={:?} len={}",
                    classify_barcode(&barcode, OperationalState::Paired),
                    barcode.len()
                );
                // Manual mode reads once. Give the user time to move the
                // product away without blocking the button or upload worker.
                #[cfg(feature = "atoms3lite_u173_bench")]
                if decode {
                    self.rearm_at = Some(now_ms + 300);
                }
                out.push(ScanLine {
                    barcode,
                    timestamp_ms: now_ms,
                });
            }
            Ok(None) => {}
            Err(_) => {
                self.faults.raise(DiagnosticCode::ScannerI2c);
                self.present = false;
                crate::READY.set(false);
                self.last_attempt_ms = Some(now_ms);
                self.warn_rate_limited(now_ms, "U173 read failed; will retry setup");
            }
        }
    }

    fn enable_1d_only(&mut self, enabled: bool) {
        self.serial.enable_1d_only(enabled);
        if !self.logged_no_1d_control {
            self.logged_no_1d_control = true;
            log::info!("scanner: the U173 has no symbology control; 1D filtering is in software");
        }
    }

    fn set_continuous_mode(&mut self, enabled: bool) {
        self.requested = enabled;
        self.serial.set_continuous_mode(enabled);
    }
}
