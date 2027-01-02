//! The cell voltage of the AtomS3 Lite's battery base, read through a 2:1 divider on GPIO8.

/// Readings outside this range are not a connected lithium cell, so they count as unknown.
const PLAUSIBLE_MV: std::ops::RangeInclusive<u32> = 2_500..=4_400;

/// Share of running time left at each cell voltage while the scanner runs from the battery base,
/// highest first. Measured in experiment 026; the cell sags far below its resting voltage. The base
/// cannot report USB power, so the percentage reads high while the cell charges.
const CURVE: [(u32, u32); 6] = [
    (3_870, 100),
    (3_720, 84),
    (3_570, 68),
    (3_460, 57),
    (3_380, 45),
    (3_040, 0),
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
