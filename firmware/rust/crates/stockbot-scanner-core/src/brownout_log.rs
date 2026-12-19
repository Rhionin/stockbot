//! What the device was doing when a brownout cut it off, so field and bench data can say which load
//! the supply could not carry. Numbers and flags only: no barcodes, networks or tokens.

/// The barcode reader was decoding.
pub const READER: u32 = 1;
/// Wi-Fi was not connected: joining or searching.
pub const JOINING: u32 = 1 << 1;
/// A request was in flight.
pub const REQUEST: u32 = 1 << 2;
/// That request had to open a new connection.
pub const NEW_CONNECTION: u32 = 1 << 3;
/// The speaker amplifier was on.
pub const AMP: u32 = 1 << 4;
/// External power was present.
pub const USB: u32 = 1 << 5;
/// The reader's 5 V output was on.
pub const SUPPLY: u32 = 1 << 6;
/// The power chip has been read this boot, so [`USB`] means something. Not part of a note's JSON.
pub const POWER_SEEN: u32 = 1 << 7;
pub const SUPPLY_KNOWN: u32 = 1 << 8;
pub const SUPPLY_WANTED: u32 = 1 << 9;

/// Oldest entries are dropped past this many.
pub const CAPACITY: usize = 32;

/// The last thing noted before the reset.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Activity {
    pub flags: u32,
    /// Last battery reading; it is not the voltage at the instant of the brownout.
    pub battery_mv: u32,
    /// Uptime at that reading.
    pub uptime_ms: u32,
}

impl Activity {
    pub fn to_json(self) -> String {
        let on = |bit| self.flags & bit != 0;
        format!(
            "{{\"reader\":{},\"joining\":{},\"request\":{},\"newConnection\":{},\"amp\":{},\"usb\":{},\"supply\":{},\"supplyKnown\":{},\"supplyWanted\":{},\"batteryMv\":{},\"uptimeMs\":{}}}",
            on(READER),
            on(JOINING),
            on(REQUEST),
            on(NEW_CONNECTION),
            on(AMP),
            on(USB),
            on(SUPPLY),
            on(SUPPLY_KNOWN),
            on(SUPPLY_WANTED),
            self.battery_mv,
            self.uptime_ms
        )
    }

    fn encode(self) -> String {
        format!("{},{},{}", self.flags, self.battery_mv, self.uptime_ms)
    }

    fn decode(text: &str) -> Option<Self> {
        let mut parts = text.split(',').map(|part| part.parse::<u32>().ok());
        Some(Self {
            flags: parts.next()??,
            battery_mv: parts.next()??,
            uptime_ms: parts.next()??,
        })
    }
}

/// The entries of a stored log, oldest first. Damaged entries are skipped.
pub fn entries(log: &str) -> Vec<Activity> {
    log.split(';').filter_map(Activity::decode).collect()
}

/// The stored log with `activity` added.
pub fn append(log: &str, activity: Activity) -> String {
    let mut all = entries(log);
    all.push(activity);
    let first = all.len().saturating_sub(CAPACITY);
    all[first..]
        .iter()
        .map(|entry| entry.encode())
        .collect::<Vec<_>>()
        .join(";")
}
