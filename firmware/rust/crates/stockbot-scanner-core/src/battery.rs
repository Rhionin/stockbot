//! The cell voltage of the AtomS3 Lite's battery base, read through a 2:1 divider on GPIO8.

/// Readings outside this range are not a connected lithium cell, so they count as unknown.
const PLAUSIBLE_MV: std::ops::RangeInclusive<u32> = 2_500..=4_400;

/// Approximate resting discharge curve of a 3.7 V lithium cell, highest first. The voltage sags
/// under load, so the percentage is a guide; experiments compare millivolts.
const CURVE: [(u32, u32); 7] = [
    (4_150, 100),
    (4_000, 85),
    (3_850, 60),
    (3_750, 40),
    (3_650, 20),
    (3_500, 5),
    (3_300, 0),
];

/// The cell voltage for a voltage measured at the pin, or `None` when no cell is plausible.
pub fn cell_millivolts(pin_mv: u16) -> Option<u16> {
    let cell = u32::from(pin_mv) * 2;
    if PLAUSIBLE_MV.contains(&cell) {
        u16::try_from(cell).ok()
    } else {
        None
    }
}

pub fn percent(cell_mv: u16) -> i32 {
    let mv = u32::from(cell_mv);
    let mut above = CURVE[0];
    if mv >= above.0 {
        return above.1 as i32;
    }
    for below in CURVE {
        if mv >= below.0 && above.0 > below.0 {
            let span = (mv - below.0) * (above.1 - below.1) / (above.0 - below.0);
            return (below.1 + span) as i32;
        }
        above = below;
    }
    0
}
