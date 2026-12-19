//! A note of what the device is doing, in RTC memory, which a brownout reset leaves in place. The
//! flash and utility crates hold the `unsafe` that the firmware crate forbids.

use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use stockbot_scanner_core::brownout_log::Activity;

const MAGIC: u32 = 0x5b0c_4a11;

/// Magic, flags, battery millivolts, uptime milliseconds.
// SAFETY: `.rtc_noinit` is ESP-IDF's section for data kept across resets; any bit pattern is a valid
// `u32`, and `MAGIC` tells a written note from power-on noise.
#[link_section = ".rtc_noinit"]
static WORDS: [AtomicU32; 4] = [
    AtomicU32::new(0),
    AtomicU32::new(0),
    AtomicU32::new(0),
    AtomicU32::new(0),
];

/// The note left before the last reset, if there is one, and a clean slate for this boot. Call once,
/// before anything else here.
pub fn take() -> Option<Activity> {
    let left = (WORDS[0].load(Relaxed) == MAGIC).then(|| Activity {
        flags: WORDS[1].load(Relaxed),
        battery_mv: WORDS[2].load(Relaxed),
        uptime_ms: WORDS[3].load(Relaxed),
    });
    for word in &WORDS[1..] {
        word.store(0, Relaxed);
    }
    WORDS[0].store(MAGIC, Relaxed);
    left
}

// Serialize writers using ordinary RAM. Xtensa compare-and-swap cannot target RTC memory.
static ACTIVITY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn set(flag: u32, on: bool) {
    let _guard = ACTIVITY_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let flags = WORDS[1].load(Relaxed);
    WORDS[1].store(if on { flags | flag } else { flags & !flag }, Relaxed);
}

/// Whether any of the activities in `flags` is marked.
pub fn flag(flags: u32) -> bool {
    WORDS[1].load(Relaxed) & flags != 0
}

pub fn set_battery(battery_mv: u32) {
    WORDS[2].store(battery_mv, Relaxed);
}

pub fn set_uptime(uptime_ms: u32) {
    WORDS[3].store(uptime_ms, Relaxed);
}
