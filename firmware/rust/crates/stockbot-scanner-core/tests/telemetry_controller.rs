//! Telemetry the controller records, sends and traces.

#[path = "common/mod.rs"]
mod common;

use std::cell::RefCell;
use std::rc::Rc;

use common::controller_fakes::{
    MockClient, MockDisplay, MockFeedback, MockNvs, MockPortal, MockPower, MockScanner, MockWifi,
    SharedMockClient, SharedMockNvs, SharedMockWifi,
};
use common::memory_ring_storage::MemoryRingStorage;

use stockbot_scanner_core::telemetry::{BuildInfo, StorageState, BOOT_LOG_KEY};
use stockbot_scanner_core::{AudioCue, HttpCallResult, RingBuffer, ScannerController};

const BARCODE: &str = "041220576463";

struct Rig {
    scanner: MockScanner,
    display: MockDisplay,
    feedback: MockFeedback,
    power: MockPower,
    nvs: Rc<RefCell<MockNvs>>,
    nvs_port: SharedMockNvs,
    portal: MockPortal,
    client: Rc<RefCell<MockClient>>,
    client_port: SharedMockClient,
    wifi: Rc<RefCell<MockWifi>>,
    wifi_port: SharedMockWifi,
    ring: RingBuffer<MemoryRingStorage>,
}

fn rig() -> Rig {
    let nvs = Rc::new(RefCell::new(MockNvs::default()));
    nvs.borrow_mut().cfg.wifi_ssid = "HomeNetwork".into();
    nvs.borrow_mut().cfg.device_token = "sbd_secret".into();
    let client = Rc::new(RefCell::new(MockClient::default()));
    let wifi = Rc::new(RefCell::new(MockWifi::default()));
    Rig {
        scanner: MockScanner::default(),
        display: MockDisplay::default(),
        feedback: MockFeedback::default(),
        power: MockPower::default(),
        nvs_port: SharedMockNvs(nvs.clone()),
        nvs,
        portal: MockPortal::default(),
        client_port: SharedMockClient(client.clone()),
        client,
        wifi_port: SharedMockWifi(wifi.clone()),
        wifi,
        ring: RingBuffer::new(MemoryRingStorage::default()),
    }
}

macro_rules! controller {
    ($rig:ident) => {
        ScannerController::new(
            &mut $rig.scanner,
            &mut $rig.display,
            &mut $rig.feedback,
            &mut $rig.power,
            &mut $rig.nvs_port,
            &mut $rig.portal,
            &mut $rig.client_port,
            &mut $rig.wifi_port,
            &mut $rig.ring,
        )
    };
}

fn heartbeat_reply(status: i32, body: &str) -> HttpCallResult {
    HttpCallResult {
        transport_ok: true,
        http_status: status,
        body: body.to_owned(),
        retry_after: None,
    }
}

#[test]
fn boot_record_is_saved_at_boot_and_counts_scans() {
    let mut r = rig();
    let nvs = r.nvs.clone();
    let mut controller = controller!(r);
    controller.set_build_info(BuildInfo::new("0.1.0", "abc123", "sticks3_u173"));
    controller.set_storage_state(StorageState::FormattedForeign);
    controller.begin(0, 7, "");
    assert!(nvs.borrow().stockbot_strings[BOOT_LOG_KEY].contains("formatted_foreign"));

    controller.on_barcode_line(BARCODE, false, 10_000);
    controller.checkpoint_telemetry(11_000);

    let record = controller.boot_records().last().unwrap().clone();
    assert_eq!(record.counters.scans_accepted, 1);
    assert_eq!(record.counters.cues, 1);
    assert_eq!(record.uptime_s, 11);
    assert_eq!(record.build.build, "abc123");
    let codes: Vec<&str> = controller
        .pending_diagnostics()
        .iter()
        .map(|e| e.code.as_str())
        .collect();
    assert!(codes.contains(&"storage_formatted_foreign"), "{codes:?}");
}

#[test]
fn trace_never_carries_barcodes_network_names_or_tokens() {
    let mut r = rig();
    let mut lines = Vec::new();
    let mut sink = |line: &str| lines.push(line.to_owned());
    let mut controller = controller!(r);
    controller.set_trace(&mut sink);
    controller.begin(0, 7, "");
    controller.on_barcode_line(BARCODE, false, 10_000);
    controller.trace_telemetry(11_000);
    controller.trace_screen(12_000);
    drop(controller);

    assert!(lines.iter().any(|l| l.contains("\"t\":\"boot\"")));
    assert!(lines.iter().any(|l| l.contains("\"t\":\"screen\"")));
    assert!(lines.iter().any(|l| l.contains("\"t\":\"cue\"")));
    for line in &lines {
        for secret in [BARCODE, "HomeNetwork", "sbd_secret"] {
            assert!(!line.contains(secret), "{line}");
        }
    }
}

#[test]
fn earlier_boots_are_dropped_only_once_the_server_stores_them() {
    let mut r = rig();
    r.wifi.borrow_mut().connected = true;
    let client = r.client.clone();
    {
        let mut first = controller!(r);
        first.begin(0, 1, "");
    }
    let mut controller = controller!(r);
    controller.begin(0, 2, "");
    assert_eq!(controller.boot_records().len(), 2);

    client.borrow_mut().next_hb = heartbeat_reply(200, "{\"diagnosticsAccepted\":true}");
    controller.tick(60_000);
    assert_eq!(controller.boot_records().len(), 2, "not stored yet");

    client.borrow_mut().next_hb = heartbeat_reply(
        200,
        "{\"diagnosticsAccepted\":true,\"telemetryAccepted\":true}",
    );
    controller.tick(120_000);
    assert_eq!(controller.boot_records().len(), 1);
}

#[test]
fn the_trace_shows_scans_waiting_after_a_reboot() {
    let mut r = rig();
    {
        let mut first = controller!(r);
        first.begin(0, 1, "");
        first.on_barcode_line(BARCODE, false, 10_000);
    }
    let mut lines = Vec::new();
    let mut sink = |line: &str| lines.push(line.to_owned());
    let mut controller = controller!(r);
    controller.set_trace(&mut sink);
    controller.begin(0, 2, "");
    controller.tick(100);
    drop(controller);
    assert!(
        lines.iter().any(|l| l == "{\"t\":\"queue\",\"waiting\":1}"),
        "{lines:?}"
    );
}

#[test]
fn a_server_that_refuses_diagnostics_still_gets_heartbeats() {
    let mut r = rig();
    r.wifi.borrow_mut().connected = true;
    let client = r.client.clone();
    let mut controller = controller!(r);
    controller.begin(0, 1, "");

    client.borrow_mut().next_hb = heartbeat_reply(400, "{}");
    controller.tick(60_000);
    assert!(client.borrow().last_heartbeat_body.contains("diagnostics"));

    client.borrow_mut().next_hb = heartbeat_reply(200, "{}");
    controller.tick(10 * 60_000);
    assert!(!client.borrow().last_heartbeat_body.contains("diagnostics"));
    assert!(
        !controller.pending_diagnostics().is_empty(),
        "kept for later"
    );
}

#[test]
fn moving_to_another_server_drops_the_pairing_and_keeps_wifi() {
    let mut r = rig();
    let nvs = r.nvs.clone();
    let mut controller = controller!(r);
    controller.begin(0, 1, "");

    assert!(controller.bench_set_server("http://bench.test:47613"));
    assert_eq!(nvs.borrow().cfg.server_url, "http://bench.test:47613");
    assert_eq!(nvs.borrow().cfg.device_token, "");
    assert_eq!(nvs.borrow().cfg.wifi_ssid, "HomeNetwork");
}

#[test]
fn the_server_does_not_change_while_scans_are_waiting() {
    let mut r = rig();
    let nvs = r.nvs.clone();
    let before = nvs.borrow().cfg.server_url.clone();
    let mut controller = controller!(r);
    controller.begin(0, 1, "");
    controller.on_barcode_line(BARCODE, false, 10_000);

    assert!(!controller.bench_set_server("http://bench.test:47613"));
    assert_eq!(nvs.borrow().cfg.server_url, before);
    assert_eq!(nvs.borrow().cfg.device_token, "sbd_secret");
}

#[test]
fn the_bench_load_rearms_the_reader_off_the_dock_and_can_silence_cues() {
    let mut rig = rig();
    rig.power.status.vbus_present = false;
    let mut controller = controller!(rig);
    controller.bench_set_load(8, true);
    controller.begin(0, 7, "");
    for now_ms in [1_000, 7_900, 8_100, 8_600] {
        controller.tick(now_ms);
    }

    // On without external power, stopped for the first half second of the 8 s period, then on again.
    assert_eq!(rig.scanner.continuous_calls, [true, false, true]);
    assert!(rig.feedback.cues.is_empty(), "{:?}", rig.feedback.cues);
}

#[test]
fn a_code_that_is_not_a_product_buzzes_once_and_sends_nothing() {
    let mut rig = rig();
    let mut controller = controller!(rig);
    controller.begin(0, 7, "");
    let qr = "https://example.com/a-qr-code";
    // Held in view, then gone for a while and shown again.
    for now_ms in [10_000, 10_500, 11_000, 20_000] {
        controller.tick(now_ms);
        controller.on_barcode_line(qr, false, now_ms);
    }

    let buzzes = rig
        .feedback
        .cues
        .iter()
        .filter(|cue| **cue == AudioCue::TripleErrorBuzz)
        .count();
    assert_eq!(buzzes, 2, "{:?}", rig.feedback.cues);
    assert!(rig.client.borrow().last_send_barcode.is_empty());
}

#[test]
fn failed_boot_counter_save_refuses_scans_even_with_a_writable_queue() {
    let mut r = rig();
    r.nvs.borrow_mut().fail_saves = true;
    let mut controller = controller!(r);
    controller.begin(0, 7, "");
    controller.on_barcode_line(BARCODE, false, 10_000);
    assert_eq!(controller.ring_count(), 0);
    assert_eq!(
        controller.ui_screen(),
        stockbot_scanner_core::UiScreen::SStorageUnavailable
    );
}
