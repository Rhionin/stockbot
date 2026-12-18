//! A scan's result stays up for ten seconds, then the ready screen returns.

#[path = "common/mod.rs"]
mod common;

use std::cell::RefCell;
use std::rc::Rc;

use common::controller_fakes::{
    MockClient, MockDisplay, MockFeedback, MockNvs, MockPortal, MockPower, MockScanner, MockWifi,
    SharedMockClient, SharedMockWifi,
};
use common::memory_ring_storage::MemoryRingStorage;

use stockbot_scanner_core::{
    HttpCallResult, ParsedDeviceScanResponse, RingBuffer, ScannerController, UiScreen,
};

fn ok(body: &str) -> HttpCallResult {
    HttpCallResult {
        transport_ok: true,
        http_status: 200,
        body: body.to_owned(),
        retry_after: None,
    }
}

macro_rules! paired_controller {
    ($controller:ident, $client:ident, $wifi:ident, $online:expr) => {
        let mut scanner = MockScanner::default();
        let mut display = MockDisplay::default();
        let mut feedback = MockFeedback::default();
        let mut power = MockPower::default();
        let mut nvs = MockNvs::default();
        nvs.cfg.wifi_ssid = "Home".into();
        nvs.cfg.device_token = "sbd_test".into();
        let mut portal = MockPortal::default();
        let $client = Rc::new(RefCell::new(MockClient::default()));
        let mut client_port = SharedMockClient($client.clone());
        let $wifi = Rc::new(RefCell::new(MockWifi::default()));
        $wifi.borrow_mut().connected = $online;
        let mut wifi_port = SharedMockWifi($wifi.clone());
        let mut ring = RingBuffer::new(MemoryRingStorage::default());
        let mut $controller = ScannerController::new(
            &mut scanner,
            &mut display,
            &mut feedback,
            &mut power,
            &mut nvs,
            &mut portal,
            &mut client_port,
            &mut wifi_port,
            &mut ring,
        );
        $controller.begin(0, 1, "");
        $controller.tick(0);
    };
}

fn answer_next_scan(client: &Rc<RefCell<MockClient>>, known: bool) {
    let mut client = client.borrow_mut();
    client.next_scan = ok("");
    client.scan_body = ParsedDeviceScanResponse {
        status: "created".into(),
        known,
        product_name: "Beans".into(),
        on_hand: 3,
        ..Default::default()
    };
}

#[test]
fn a_result_gives_way_to_the_ready_screen_after_ten_seconds() {
    for (known, shown) in [
        (true, UiScreen::S3ScanResult),
        (false, UiScreen::S4UnknownBarcode),
    ] {
        paired_controller!(controller, client, wifi, true);
        answer_next_scan(&client, known);
        controller.on_barcode_line("041220576463", false, 20_000);
        controller.tick(29_999);
        assert_eq!(controller.ui_screen(), shown);
        controller.tick(30_000);
        assert_eq!(controller.ui_screen(), UiScreen::S2Idle);
    }
}

#[test]
fn time_spent_waiting_for_the_server_does_not_shorten_the_result() {
    paired_controller!(controller, client, wifi, true);
    answer_next_scan(&client, true);
    controller.on_barcode_line("041220576463", false, 20_000);
    // The board loop's clock after a request that took three seconds.
    controller.settle_screen_timer(23_000);
    controller.settle_screen_timer(24_000);
    controller.tick(32_999);
    assert_eq!(controller.ui_screen(), UiScreen::S3ScanResult);
    controller.tick(33_000);
    assert_eq!(controller.ui_screen(), UiScreen::S2Idle);
}

#[test]
fn a_newer_scan_gets_its_own_ten_seconds() {
    paired_controller!(controller, client, wifi, true);
    answer_next_scan(&client, true);
    controller.on_barcode_line("041220576463", false, 20_000);
    controller.on_barcode_line("012000161155", false, 28_000);
    controller.tick(37_999);
    assert_eq!(controller.ui_screen(), UiScreen::S3ScanResult);
    controller.tick(38_000);
    assert_eq!(controller.ui_screen(), UiScreen::S2Idle);
}

#[test]
fn sending_a_saved_scan_is_still_announced_after_its_result_times_out() {
    paired_controller!(controller, client, wifi, false);
    controller.on_barcode_line("041220576463", false, 20_000);
    assert_eq!(controller.ui_screen(), UiScreen::S5OfflineBuffered);
    controller.tick(30_000);
    assert_eq!(controller.ui_screen(), UiScreen::S2Idle);

    client.borrow_mut().next_scan = ok("__ack_all__");
    wifi.borrow_mut().connected = true;
    for now_ms in (40_000..60_000).step_by(500) {
        controller.tick(now_ms);
        if controller.ui_screen() == UiScreen::S8OfflineSent {
            return;
        }
    }
    panic!("never announced; screen is {:?}", controller.ui_screen());
}
