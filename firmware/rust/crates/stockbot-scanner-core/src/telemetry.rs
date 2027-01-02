//! Per-boot telemetry that survives a reboot until the server has it.
//!
//! One [`BootRecord`] per boot holds the build identity and bounded counters. The same JSON goes
//! to the server in the heartbeat and to the serial console as a `TLM` line, so what a bench
//! sees is what a fleet reports. No field can carry a barcode, scan id, network name, token or
//! free text: strings are build identity or allowlisted codes, everything else is a number.

use crate::diagnostics::DiagnosticCode;
use crate::scanner_ports::NvsStore;

pub const BOOT_LOG_KEY: &str = "boots_v1";
/// The current boot plus the three before it.
pub const BOOT_LOG_CAPACITY: usize = 4;
/// A crash loses at most this much of the current boot's counters.
pub const CHECKPOINT_INTERVAL_MS: u64 = 5 * 60 * 1000;
const WRITE_RETRY_MS: u64 = 60_000;
const IDENTITY_MAX_LEN: usize = 48;

/// What happened to the offline scan storage when this boot opened it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum StorageState {
    #[default]
    Unknown,
    Mounted,
    FormattedBlank,
    FormattedForeign,
    Refused,
}

impl StorageState {
    const ALL: [Self; 5] = [
        Self::Unknown,
        Self::Mounted,
        Self::FormattedBlank,
        Self::FormattedForeign,
        Self::Refused,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Mounted => "mounted",
            Self::FormattedBlank => "formatted_blank",
            Self::FormattedForeign => "formatted_foreign",
            Self::Refused => "refused",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == value)
    }

    /// The journal event for an outcome worth reporting on its own. A plain mount is not.
    pub const fn event(self) -> Option<DiagnosticCode> {
        match self {
            Self::FormattedBlank => Some(DiagnosticCode::StorageFormattedBlank),
            Self::FormattedForeign => Some(DiagnosticCode::StorageFormattedForeign),
            Self::Refused => Some(DiagnosticCode::StorageMountRefused),
            Self::Unknown | Self::Mounted => None,
        }
    }
}

/// Which firmware this is. Values outside `[A-Za-z0-9._+-]` are replaced.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BuildInfo {
    pub firmware: String,
    pub build: String,
    pub target: String,
}

impl BuildInfo {
    pub fn new(firmware: &str, build: &str, target: &str) -> Self {
        Self {
            firmware: identity(firmware),
            build: identity(build),
            target: identity(target),
        }
    }
}

fn identity(value: &str) -> String {
    value
        .chars()
        .take(IDENTITY_MAX_LEN)
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '.' | '_' | '+' | '-' => c,
            _ => '_',
        })
        .collect()
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Counters {
    pub scans_accepted: u32,
    pub scans_refused: u32,
    pub cues: u32,
    pub amp_cycles: u32,
    pub scanner_i2c_errors: u32,
    pub power_i2c_errors: u32,
    pub imu_errors: u32,
    pub wifi_reconnects: u32,
}

const COUNTER_COUNT: usize = 8;

impl Counters {
    fn to_array(&self) -> [u32; COUNTER_COUNT] {
        [
            self.scans_accepted,
            self.scans_refused,
            self.cues,
            self.amp_cycles,
            self.scanner_i2c_errors,
            self.power_i2c_errors,
            self.imu_errors,
            self.wifi_reconnects,
        ]
    }

    fn from_array(v: [u32; COUNTER_COUNT]) -> Self {
        Self {
            scans_accepted: v[0],
            scans_refused: v[1],
            cues: v[2],
            amp_cycles: v[3],
            scanner_i2c_errors: v[4],
            power_i2c_errors: v[5],
            imu_errors: v[6],
            wifi_reconnects: v[7],
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BootRecord {
    pub boot_id: String,
    pub build: BuildInfo,
    pub reset: DiagnosticCode,
    pub storage: StorageState,
    pub uptime_s: u32,
    pub counters: Counters,
    /// Lowest free heap seen, in bytes; 0 when unknown.
    pub min_free_heap: u32,
    /// Lowest cell voltage seen, in millivolts; 0 when unknown.
    pub min_battery_mv: u16,
}

impl BootRecord {
    pub fn to_json(&self) -> String {
        let c = &self.counters;
        format!(
            "{{\"bootId\":\"{}\",\"firmware\":\"{}\",\"build\":\"{}\",\"target\":\"{}\",\
             \"reset\":\"{}\",\"storage\":\"{}\",\"uptimeS\":{},\"scansAccepted\":{},\
             \"scansRefused\":{},\"cues\":{},\"ampCycles\":{},\"scannerI2cErrors\":{},\
             \"powerI2cErrors\":{},\"imuErrors\":{},\"wifiReconnects\":{},\"minFreeHeap\":{},\
             \"minBatteryMv\":{}}}",
            identity(&self.boot_id),
            self.build.firmware,
            self.build.build,
            self.build.target,
            self.reset.as_str(),
            self.storage.as_str(),
            self.uptime_s,
            c.scans_accepted,
            c.scans_refused,
            c.cues,
            c.amp_cycles,
            c.scanner_i2c_errors,
            c.power_i2c_errors,
            c.imu_errors,
            c.wifi_reconnects,
            self.min_free_heap,
            self.min_battery_mv,
        )
    }

    fn encode(&self) -> String {
        let mut fields = vec![
            identity(&self.boot_id),
            self.build.firmware.clone(),
            self.build.build.clone(),
            self.build.target.clone(),
            self.reset.as_str().to_owned(),
            self.storage.as_str().to_owned(),
            self.uptime_s.to_string(),
            self.min_free_heap.to_string(),
        ];
        fields.extend(self.counters.to_array().map(|n| n.to_string()));
        fields.push(self.min_battery_mv.to_string());
        fields.join("|")
    }

    fn decode(line: &str) -> Option<Self> {
        let fields: Vec<&str> = line.split('|').collect();
        // Records written before the battery voltage was added end at the counters.
        let before_battery = 8 + COUNTER_COUNT;
        if !(before_battery..=before_battery + 1).contains(&fields.len()) || fields[0].is_empty() {
            return None;
        }
        let mut counters = [0u32; COUNTER_COUNT];
        for (slot, text) in counters.iter_mut().zip(&fields[8..before_battery]) {
            *slot = text.parse().ok()?;
        }
        Some(Self {
            boot_id: identity(fields[0]),
            build: BuildInfo::new(fields[1], fields[2], fields[3]),
            reset: DiagnosticCode::parse(fields[4])?,
            storage: StorageState::parse(fields[5])?,
            uptime_s: fields[6].parse().ok()?,
            min_free_heap: fields[7].parse().ok()?,
            counters: Counters::from_array(counters),
            min_battery_mv: match fields.get(before_battery) {
                Some(text) => text.parse().ok()?,
                None => 0,
            },
        })
    }
}

/// The retained boot records, newest last. The last entry is the running boot once
/// [`BootLog::start`] has been called.
#[derive(Default)]
pub struct BootLog {
    records: Vec<BootRecord>,
    started: bool,
    dirty: bool,
    next_write_ms: u64,
}

impl BootLog {
    pub fn load(&mut self, encoded: Option<String>) {
        self.records = encoded
            .as_deref()
            .and_then(|text| text.strip_prefix("v1"))
            .map(|body| body.lines().filter_map(BootRecord::decode).collect())
            .unwrap_or_default();
        self.started = false;
        self.dirty = false;
        self.next_write_ms = 0;
    }

    pub fn start(&mut self, record: BootRecord) {
        while self.records.len() >= BOOT_LOG_CAPACITY {
            self.records.remove(0);
        }
        self.records.push(record);
        self.started = true;
        self.dirty = true;
    }

    pub fn records(&self) -> &[BootRecord] {
        &self.records
    }

    pub fn current(&self) -> Option<&BootRecord> {
        self.started.then(|| self.records.last()).flatten()
    }

    /// Changes the running boot's record; written at the next checkpoint.
    pub fn update(&mut self, change: impl FnOnce(&mut BootRecord)) {
        if !self.started {
            return;
        }
        if let Some(record) = self.records.last_mut() {
            change(record);
            self.dirty = true;
        }
    }

    /// Drops records the server has stored. The running boot stays, since it is still counting.
    pub fn acknowledge(&mut self, boot_ids: &[String]) {
        let current = self.current().map(|r| r.boot_id.clone());
        let before = self.records.len();
        self.records.retain(|r| {
            current.as_deref() == Some(r.boot_id.as_str()) || !boot_ids.contains(&r.boot_id)
        });
        self.dirty |= before != self.records.len();
    }

    /// Writes when a checkpoint is due, or now when `force`.
    pub fn persist(&mut self, nvs: &mut dyn NvsStore, now_ms: u64, uptime_s: u32, force: bool) {
        if !force && now_ms < self.next_write_ms {
            return;
        }
        self.update(|r| r.uptime_s = uptime_s);
        if !self.dirty {
            return;
        }
        let mut encoded = String::from("v1");
        for record in &self.records {
            encoded.push('\n');
            encoded.push_str(&record.encode());
        }
        if nvs.stockbot_set_str(BOOT_LOG_KEY, &encoded) {
            self.dirty = false;
            self.next_write_ms = now_ms.saturating_add(CHECKPOINT_INTERVAL_MS);
        } else {
            self.next_write_ms = now_ms.saturating_add(WRITE_RETRY_MS);
        }
    }
}

/// A command typed on the bench console. Barcodes are plain lines; commands start with `!` and
/// are taken only from the USB console, never from a barcode reader.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BenchCommand {
    Scan(String),
    Wifi(bool),
    Reboot,
    /// Seconds between forced re-reads of whatever the reader sees; 0 stops.
    Reread(u32),
    /// Keep the stick's own cues silent.
    Mute(bool),
    /// Run or stop the reader-power trial on battery.
    Trial(bool),
    Matrix(u8),
    /// Simulate holding the trigger for `hold` seconds out of every `every` seconds; `(0, 0)` stops.
    Press {
        hold_s: u32,
        every_s: u32,
    },
    Cue(crate::AudioCue),
    Telemetry,
    Screen,
    /// Hold the screen backlight at this brightness to measure its draw; `None` releases it.
    Light(Option<u8>),
    /// Arm an unattended scan load for the next power-on, or cancel it with `None`.
    Load(Option<crate::scan_load::LoadPlan>),
    /// Point the device at another server and drop its pairing.
    Server(String),
}

pub fn parse_bench_command(line: &str) -> Option<BenchCommand> {
    let mut words = line.trim().strip_prefix('!')?.split_whitespace();
    let command = match (words.next()?, words.next()) {
        ("scan", Some(code)) => BenchCommand::Scan(code.to_owned()),
        ("wifi", Some("on")) => BenchCommand::Wifi(true),
        ("wifi", Some("off")) => BenchCommand::Wifi(false),
        ("reboot", None) => BenchCommand::Reboot,
        ("reread", Some(seconds)) => BenchCommand::Reread(seconds.parse().ok()?),
        ("mute", Some("on")) => BenchCommand::Mute(true),
        ("mute", Some("off")) => BenchCommand::Mute(false),
        ("matrix", Some("stop")) => BenchCommand::Matrix(0),
        ("matrix", Some(mode)) if matches!(mode.as_bytes(), [b'A'..=b'F']) => {
            BenchCommand::Matrix(mode.as_bytes()[0])
        }
        ("trial", Some("on")) => BenchCommand::Trial(true),
        ("trial", Some("off")) => BenchCommand::Trial(false),
        ("press", Some("off")) => BenchCommand::Press {
            hold_s: 0,
            every_s: 0,
        },
        ("press", Some(hold)) => {
            let hold_s: u32 = hold.parse().ok()?;
            let every_s: u32 = words.next()?.parse().ok()?;
            if hold_s == 0 || every_s <= hold_s {
                return None;
            }
            BenchCommand::Press { hold_s, every_s }
        }
        ("cue", Some(name)) => BenchCommand::Cue(
            crate::tone::ALL_CUES
                .into_iter()
                .find(|cue| format!("{cue:?}").eq_ignore_ascii_case(name))?,
        ),
        ("light", Some("auto")) => BenchCommand::Light(None),
        ("light", Some(level)) => BenchCommand::Light(Some(level.parse().ok()?)),
        ("load", Some("off")) => BenchCommand::Load(None),
        ("load", Some(scans)) => BenchCommand::Load(Some(crate::scan_load::LoadPlan::new(
            scans.parse().ok()?,
            words.next()?.parse().ok()?,
            words.next()?,
        )?)),
        ("tlm", None) => BenchCommand::Telemetry,
        ("screen", None) => BenchCommand::Screen,
        ("server", Some(url)) if url.starts_with("http://") || url.starts_with("https://") => {
            BenchCommand::Server(url.to_owned())
        }
        _ => return None,
    };
    words.next().is_none().then_some(command)
}

/// Hides digit runs long enough to be a barcode or a code someone could use.
pub fn mask_long_digit_runs(text: &str) -> String {
    let mut out = String::new();
    let mut run = String::new();
    for c in text.chars().chain(std::iter::once('\0')) {
        if c.is_ascii_digit() {
            run.push(c);
            continue;
        }
        if run.len() >= 6 {
            out.push('#');
        } else {
            out.push_str(&run);
        }
        run.clear();
        if c != '\0' {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::AudioCue;

    fn record(boot_id: &str) -> BootRecord {
        BootRecord {
            boot_id: boot_id.to_owned(),
            build: BuildInfo::new("0.1.0", "abc123", "sticks3_u173"),
            reset: DiagnosticCode::ResetPowerOn,
            storage: StorageState::Mounted,
            uptime_s: 7,
            counters: Counters {
                scans_accepted: 5,
                amp_cycles: 2,
                wifi_reconnects: 1,
                ..Counters::default()
            },
            min_free_heap: 40_000,
            min_battery_mv: 3_700,
        }
    }

    #[test]
    fn a_record_saved_before_battery_voltage_still_loads() {
        let mut expected = record("b1-0-aabb");
        let encoded = expected.encode();
        let old = encoded.rsplit_once('|').unwrap().0;
        expected.min_battery_mv = 0;
        assert_eq!(BootRecord::decode(old), Some(expected));
    }

    #[test]
    fn boot_record_round_trips_and_rejects_damage() {
        let original = record("b1-0-aabb");
        assert_eq!(
            BootRecord::decode(&original.encode()),
            Some(original.clone())
        );
        assert_eq!(BootRecord::decode("b1|0.1.0"), None);
        assert_eq!(
            BootRecord::decode(&original.encode().replace("mounted", "x")),
            None
        );
        assert!(original.to_json().contains("\"scansAccepted\":5"));
    }

    #[test]
    fn identity_strings_cannot_carry_free_text() {
        let build = BuildInfo::new("1.0\",\"ssid\":\"home net", "a|b\nc", &"x".repeat(90));
        assert_eq!(build.firmware, "1.0___ssid___home_net");
        assert_eq!(build.build, "a_b_c");
        assert_eq!(build.target.len(), IDENTITY_MAX_LEN);
    }

    #[test]
    fn log_is_bounded_and_acknowledge_keeps_the_running_boot() {
        let mut log = BootLog::default();
        log.load(None);
        for n in 0..6 {
            log.start(record(&format!("b{n}")));
        }
        let ids: Vec<String> = log.records().iter().map(|r| r.boot_id.clone()).collect();
        assert_eq!(ids, ["b2", "b3", "b4", "b5"]);
        log.acknowledge(&ids);
        assert_eq!(log.records().len(), 1);
        assert_eq!(log.current().unwrap().boot_id, "b5");
    }

    #[test]
    fn bench_commands_need_the_prefix_and_exact_shape() {
        assert_eq!(
            parse_bench_command("!scan 4011"),
            Some(BenchCommand::Scan("4011".to_owned()))
        );
        assert_eq!(
            parse_bench_command("!wifi off"),
            Some(BenchCommand::Wifi(false))
        );
        assert_eq!(
            parse_bench_command("!cue tripleerrorbuzz"),
            Some(BenchCommand::Cue(AudioCue::TripleErrorBuzz))
        );
        assert_eq!(
            parse_bench_command("!reread 8"),
            Some(BenchCommand::Reread(8))
        );
        assert_eq!(
            parse_bench_command("!mute on"),
            Some(BenchCommand::Mute(true))
        );
        assert_eq!(parse_bench_command("!reread soon"), None);
        assert_eq!(
            parse_bench_command("!light 0"),
            Some(BenchCommand::Light(Some(0)))
        );
        assert_eq!(
            parse_bench_command("!light auto"),
            Some(BenchCommand::Light(None))
        );
        assert_eq!(parse_bench_command("!light 256"), None);
        assert_eq!(parse_bench_command("4011"), None);
        assert_eq!(parse_bench_command("!reboot now"), None);
        assert_eq!(parse_bench_command("!cue nothing"), None);
    }

    #[test]
    fn long_digit_runs_are_masked() {
        assert_eq!(mask_long_digit_runs("041220576463 x2"), "# x2");
        assert_eq!(mask_long_digit_runs("3 waiting"), "3 waiting");
    }
}
