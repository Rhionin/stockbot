//! Small, privacy-safe device diagnostics that survive a reboot until reported.

use std::cell::Cell;
use std::rc::Rc;

pub const JOURNAL_KEY: &str = "diag_v1";
pub const JOURNAL_CAPACITY: usize = 16;
pub const HEARTBEAT_BATCH: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum DiagnosticCode {
    ResetPowerOn = 0,
    ResetExternal = 1,
    ResetSoftware = 2,
    ResetPanic = 3,
    ResetInterruptWatchdog = 4,
    ResetTaskWatchdog = 5,
    ResetWatchdog = 6,
    ResetDeepSleep = 7,
    ResetBrownout = 8,
    ResetUnknown = 9,
    ResetSdio = 10,
    ResetUsb = 11,
    ResetJtag = 12,
    ResetEfuse = 13,
    ResetPowerGlitch = 14,
    ResetCpuLockup = 15,
    ScannerI2c = 16,
    PowerI2c = 17,
    DisplayInit = 18,
    DisplayTransfer = 19,
    SpeakerInit = 20,
    SpeakerTransfer = 21,
    ImuInit = 22,
    ImuRead = 23,
    StorageFormattedBlank = 24,
    StorageFormattedForeign = 25,
    StorageMountRefused = 26,
    StorageWriteFailed = 27,
    ScanRefused = 28,
}

impl DiagnosticCode {
    pub const ALL: [Self; 29] = [
        Self::ResetPowerOn,
        Self::ResetExternal,
        Self::ResetSoftware,
        Self::ResetPanic,
        Self::ResetInterruptWatchdog,
        Self::ResetTaskWatchdog,
        Self::ResetWatchdog,
        Self::ResetDeepSleep,
        Self::ResetBrownout,
        Self::ResetUnknown,
        Self::ResetSdio,
        Self::ResetUsb,
        Self::ResetJtag,
        Self::ResetEfuse,
        Self::ResetPowerGlitch,
        Self::ResetCpuLockup,
        Self::ScannerI2c,
        Self::PowerI2c,
        Self::DisplayInit,
        Self::DisplayTransfer,
        Self::SpeakerInit,
        Self::SpeakerTransfer,
        Self::ImuInit,
        Self::ImuRead,
        Self::StorageFormattedBlank,
        Self::StorageFormattedForeign,
        Self::StorageMountRefused,
        Self::StorageWriteFailed,
        Self::ScanRefused,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ResetPowerOn => "reset_power_on",
            Self::ResetExternal => "reset_external",
            Self::ResetSoftware => "reset_software",
            Self::ResetPanic => "reset_panic",
            Self::ResetInterruptWatchdog => "reset_interrupt_watchdog",
            Self::ResetTaskWatchdog => "reset_task_watchdog",
            Self::ResetWatchdog => "reset_watchdog",
            Self::ResetDeepSleep => "reset_deep_sleep",
            Self::ResetBrownout => "reset_brownout",
            Self::ResetUnknown => "reset_unknown",
            Self::ResetSdio => "reset_sdio",
            Self::ResetUsb => "reset_usb",
            Self::ResetJtag => "reset_jtag",
            Self::ResetEfuse => "reset_efuse",
            Self::ResetPowerGlitch => "reset_power_glitch",
            Self::ResetCpuLockup => "reset_cpu_lockup",
            Self::ScannerI2c => "scanner_i2c",
            Self::PowerI2c => "power_i2c",
            Self::DisplayInit => "display_init",
            Self::DisplayTransfer => "display_transfer",
            Self::SpeakerInit => "speaker_init",
            Self::SpeakerTransfer => "speaker_transfer",
            Self::ImuInit => "imu_init",
            Self::ImuRead => "imu_read",
            Self::StorageFormattedBlank => "storage_formatted_blank",
            Self::StorageFormattedForeign => "storage_formatted_foreign",
            Self::StorageMountRefused => "storage_mount_refused",
            Self::StorageWriteFailed => "storage_write_failed",
            Self::ScanRefused => "scan_refused",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|code| code.as_str() == value)
    }

    const fn is_fault(self) -> bool {
        !matches!(
            self,
            Self::ResetPowerOn
                | Self::ResetExternal
                | Self::ResetSoftware
                | Self::ResetPanic
                | Self::ResetInterruptWatchdog
                | Self::ResetTaskWatchdog
                | Self::ResetWatchdog
                | Self::ResetDeepSleep
                | Self::ResetBrownout
                | Self::ResetUnknown
                | Self::ResetSdio
                | Self::ResetUsb
                | Self::ResetJtag
                | Self::ResetEfuse
                | Self::ResetPowerGlitch
                | Self::ResetCpuLockup
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiagnosticEvent {
    pub id: String,
    pub boot_id: String,
    pub code: DiagnosticCode,
    pub uptime_s: u32,
}

impl DiagnosticEvent {
    pub fn new(boot_id: &str, code: DiagnosticCode, uptime_s: u32) -> Option<Self> {
        if boot_id.is_empty()
            || boot_id.len() > 48
            || !boot_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return None;
        }
        Some(Self {
            id: format!("{boot_id}-{}", code.as_str()),
            boot_id: boot_id.to_owned(),
            code,
            uptime_s,
        })
    }
}

/// Shared, in-memory latch. Repeated reports of the same fault collapse to one bit until the
/// controller journals it, so a failing device cannot cause log or flash-write storms.
#[derive(Clone, Default)]
pub struct FaultSignals(Rc<Cell<u32>>);

impl FaultSignals {
    pub fn raise(&self, code: DiagnosticCode) {
        if code.is_fault() {
            self.0.set(self.0.get() | (1u32 << code as u8));
        }
    }

    pub fn take(&self) -> u32 {
        self.0.replace(0)
    }
}

#[derive(Default)]
pub struct DiagnosticJournal {
    events: Vec<DiagnosticEvent>,
    persisted: String,
    dirty: bool,
    retry_after_ms: u64,
}

impl DiagnosticJournal {
    pub fn load(&mut self, encoded: Option<String>) {
        self.persisted = encoded.unwrap_or_default();
        self.events = decode(&self.persisted);
        self.dirty = false;
    }

    pub fn pending(&self) -> Vec<DiagnosticEvent> {
        self.events.iter().take(HEARTBEAT_BATCH).cloned().collect()
    }

    pub fn record(&mut self, boot_id: &str, code: DiagnosticCode, uptime_s: u32) -> bool {
        if self
            .events
            .iter()
            .any(|event| event.boot_id == boot_id && event.code == code)
        {
            return false;
        }
        let Some(event) = DiagnosticEvent::new(boot_id, code, uptime_s) else {
            return false;
        };
        if self.events.len() == JOURNAL_CAPACITY {
            self.events.remove(0);
        }
        self.events.push(event);
        self.dirty = true;
        true
    }

    pub fn acknowledge(&mut self, ids: &[String]) -> bool {
        if ids.is_empty() {
            return false;
        }
        let before = self.events.len();
        self.events
            .retain(|event| !ids.iter().any(|id| id == &event.id));
        self.dirty |= before != self.events.len();
        before != self.events.len()
    }

    /// Writes only when the journal changed. Failed NVS writes are retried at most once a minute.
    pub fn persist(&mut self, nvs: &mut dyn crate::scanner_ports::NvsStore, now_ms: u64) {
        if !self.dirty || now_ms < self.retry_after_ms {
            return;
        }
        let next = encode(&self.events);
        if next == self.persisted {
            self.dirty = false;
            return;
        }
        if nvs.stockbot_set_str(JOURNAL_KEY, &next) {
            self.persisted = next;
            self.dirty = false;
        } else {
            self.retry_after_ms = now_ms.saturating_add(60_000);
        }
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.events.len()
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }
}

fn encode(events: &[DiagnosticEvent]) -> String {
    let mut out = String::from("v1");
    for event in events {
        out.push('\n');
        out.push_str(&event.boot_id);
        out.push('|');
        out.push_str(event.code.as_str());
        out.push('|');
        out.push_str(&event.uptime_s.to_string());
    }
    out
}

fn decode(encoded: &str) -> Vec<DiagnosticEvent> {
    let mut lines = encoded.lines();
    if lines.next() != Some("v1") {
        return Vec::new();
    }
    lines
        .filter_map(|line| {
            let mut fields = line.split('|');
            let boot_id = fields.next()?;
            let code = DiagnosticCode::parse(fields.next()?)?;
            let uptime_s = fields.next()?.parse().ok()?;
            if fields.next().is_some() {
                return None;
            }
            DiagnosticEvent::new(boot_id, code, uptime_s)
        })
        .take(JOURNAL_CAPACITY)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_id_contains_only_boot_and_allowlisted_code() {
        let event =
            DiagnosticEvent::new("b3-123-aabbccdd", DiagnosticCode::ResetBrownout, 17).unwrap();
        assert_eq!(event.id, "b3-123-aabbccdd-reset_brownout");
        assert!(
            DiagnosticEvent::new("b3|wifi-password", DiagnosticCode::ResetUnknown, 0).is_none()
        );
    }

    #[test]
    fn journal_round_trips_allowlisted_events_without_arbitrary_payloads() {
        let mut journal = DiagnosticJournal::default();
        assert!(journal.record("boot-a", DiagnosticCode::ResetPowerOn, 0));
        assert!(journal.record("boot-a", DiagnosticCode::ScannerI2c, 9));
        let encoded = encode(&journal.events);
        assert_eq!(decode(&encoded), journal.events);
        assert!(!encoded.contains("ssid"));
        assert!(!encoded.contains("barcode"));
        assert!(!encoded.contains("password"));
    }

    #[test]
    fn repeated_faults_same_boot_are_coalesced_and_acknowledged_by_id() {
        let mut journal = DiagnosticJournal::default();
        assert!(journal.record("boot-a", DiagnosticCode::PowerI2c, 1));
        assert!(!journal.record("boot-a", DiagnosticCode::PowerI2c, 2));
        assert!(journal.record("boot-b", DiagnosticCode::PowerI2c, 1));
        let ack = vec!["boot-a-power_i2c".to_owned()];
        assert!(journal.acknowledge(&ack));
        assert_eq!(journal.pending()[0].boot_id, "boot-b");
    }

    #[test]
    fn journal_and_fault_latch_are_bounded() {
        let mut journal = DiagnosticJournal::default();
        for boot in 0..=(JOURNAL_CAPACITY as u32) {
            journal.record(&format!("b{boot}"), DiagnosticCode::ResetPowerOn, 0);
        }
        assert_eq!(journal.len(), JOURNAL_CAPACITY);
        assert_eq!(journal.pending().len(), HEARTBEAT_BATCH);

        let faults = FaultSignals::default();
        faults.raise(DiagnosticCode::ScannerI2c);
        faults.raise(DiagnosticCode::ScannerI2c);
        assert_eq!(faults.take(), 1 << DiagnosticCode::ScannerI2c as u8);
        assert_eq!(faults.take(), 0);
        faults.raise(DiagnosticCode::ResetBrownout);
        assert_eq!(faults.take(), 0);
    }
}
