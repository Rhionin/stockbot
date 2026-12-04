//! Firmware OTA target ids and the embedded `stockbot-fw-target:<id>` marker (issue #445 S7).

/// Target ids from [firmware-ota.md](https://github.com/Rhionin/stockbot/blob/master/docs/design/firmware-ota.md) §2.
pub const TARGET_IDS: [&str; 4] = [
    "sticks3_u173",
    "sticks3_u173_uart",
    "atoms3lite_u173_bench",
    "atoms3lite_symcode_hid",
];

// The colon is pushed separately so the full `stockbot-fw-target:` prefix never exists as one string
// literal. CI counts occurrences of the prefix followed by an id in the app image, and a literal laid
// out next to an id string would count as a second marker.
const MARKER_NAME: &str = "stockbot-fw-target";

fn marker_string(target_id: &str) -> String {
    let mut out = String::with_capacity(MARKER_NAME.len() + 1 + target_id.len() + 1);
    out.push_str(MARKER_NAME);
    out.push(':');
    out.push_str(target_id);
    out
}

/// Returns the NUL-terminated marker bytes CI greps for in the app image.
pub fn marker_with_nul(target_id: &str) -> Option<Vec<u8>> {
    if !TARGET_IDS.contains(&target_id) {
        return None;
    }
    let mut out = marker_string(target_id);
    out.push('\0');
    Some(out.into_bytes())
}

/// Full marker string without the trailing NUL (for logging).
pub fn marker_text(target_id: &str) -> Option<String> {
    TARGET_IDS
        .contains(&target_id)
        .then(|| marker_string(target_id))
}
