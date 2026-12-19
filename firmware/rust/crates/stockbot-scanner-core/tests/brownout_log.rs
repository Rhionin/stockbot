use stockbot_scanner_core::brownout_log::{self, Activity, CAPACITY};

fn at(uptime_ms: u32) -> Activity {
    Activity {
        flags: brownout_log::READER | brownout_log::REQUEST,
        battery_mv: 3800,
        uptime_ms,
    }
}

#[test]
fn entries_survive_storage_in_order_and_the_oldest_go_first() {
    let mut log = String::new();
    for uptime_ms in 0..CAPACITY as u32 + 3 {
        log = brownout_log::append(&log, at(uptime_ms));
    }
    let entries = brownout_log::entries(&log);
    assert_eq!(entries.len(), CAPACITY);
    assert_eq!(entries[0], at(3));
    assert_eq!(entries[CAPACITY - 1], at(CAPACITY as u32 + 2));
}

#[test]
fn damaged_storage_does_not_lose_the_readable_entries() {
    let log = brownout_log::append("garbage;1,2;5,3800,7", at(9));
    assert_eq!(brownout_log::entries(&log).len(), 2);
}

#[test]
fn an_entry_names_each_activity() {
    assert_eq!(
        at(12).to_json(),
        "{\"reader\":true,\"joining\":false,\"request\":true,\"newConnection\":false,\"amp\":false,\"usb\":false,\"supply\":false,\"supplyKnown\":false,\"supplyWanted\":false,\"batteryMv\":3800,\"uptimeMs\":12}"
    );
}
