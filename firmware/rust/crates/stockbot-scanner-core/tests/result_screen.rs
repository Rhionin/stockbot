//! A scan's result stays up for ten seconds, then the ready screen returns.

#[path = "common/mod.rs"]
mod common;

use std::cell::RefCell;
use std::rc::Rc;

use common::controller_fakes::{
    MockClient, MockDisplay, MockFeedback, MockNvs, MockPortal, MockPower, MockScanner, MockWifi,
    SharedMockClient, SharedMockDisplay, SharedMockWifi,
};
use common::memory_ring_storage::MemoryRingStorage;

use stockbot_scanner_core::telemetry::BootRecord;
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
    ($controller:ident, $client:ident, $wifi:ident, $online:expr $(, $draws:ident)?) => {
        paired_controller!(@build $controller, $client, $wifi, $online, shared_display $(, $draws)?)
    };
    ($controller:ident, $client:ident, $wifi:ident, $online:expr; $shown:ident) => {
        paired_controller!(@build $controller, $client, $wifi, $online, $shown)
    };
    (@build $controller:ident, $client:ident, $wifi:ident, $online:expr, $shown:ident $(, $draws:ident)?) => {
        let mut scanner = MockScanner::default();
        let $shown = Rc::new(RefCell::new(MockDisplay::default()));
        $(let $draws = $shown.borrow().render_calls.clone();)?
        let mut display = SharedMockDisplay($shown.clone());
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

#[test]
fn a_product_still_in_view_when_its_answer_arrives_is_not_counted_again() {
    paired_controller!(controller, client, wifi, true);
    answer_next_scan(&client, true);
    controller.on_barcode_line("041220576463", false, 20_000);
    // The answer took three seconds, longer than the cooldown.
    controller.settle_screen_timer(23_000);
    controller.on_barcode_line("041220576463", false, 23_100);
    controller.checkpoint_telemetry(23_200);
    assert_eq!(accepted(controller.boot_records()), 1);

    controller.on_barcode_line("041220576463", false, 24_100);
    controller.checkpoint_telemetry(24_200);
    assert_eq!(accepted(controller.boot_records()), 1);
    controller.on_barcode_line("041220576463", false, 25_600);
    controller.checkpoint_telemetry(25_700);
    assert_eq!(accepted(controller.boot_records()), 2);
}

fn accepted(records: &[BootRecord]) -> u32 {
    records.last().unwrap().counters.scans_accepted
}

#[test]
fn a_delayed_response_does_not_block_capture_or_ack_a_later_scan() {
    paired_controller!(controller, client, wifi, true);
    client.borrow_mut().background = true;
    for (index, code) in ["4011", "4012", "4013"].into_iter().enumerate() {
        let now = 20_000 + index as u64 * 1_000;
        controller.on_barcode_line(code, false, now);
        controller.tick(now);
        assert_eq!(controller.ring_count(), index + 1);
        assert_eq!(client.borrow().send_order.len(), 1);
    }
    for i in 0..3 {
        let id = client.borrow().send_order[i].clone();
        client.borrow_mut().completed = Some((
            ok(""),
            ParsedDeviceScanResponse {
                id,
                status: "created".into(),
                known: true,
                ..Default::default()
            },
        ));
        controller.tick(23_000 + 100 * i as u64);
        assert_eq!(controller.ring_count(), 2 - i);
        if i < 2 {
            assert_eq!(controller.ui_screen(), UiScreen::S5OfflineBuffered);
        }
    }
    assert_eq!(controller.ui_screen(), UiScreen::S3ScanResult);
    assert_eq!(client.borrow().send_order.len(), 3);
}

#[test]
fn reconnect_retries_the_persisted_id_after_an_unrelated_reply() {
    paired_controller!(controller, client, wifi, false);
    client.borrow_mut().background = true;
    wifi.borrow_mut().connected = false;
    controller.on_barcode_line("4011", false, 1000);
    controller.tick(1000);
    assert!(client.borrow().send_order.is_empty());
    wifi.borrow_mut().connected = true;
    controller.tick(2000);
    let id = client.borrow().send_order[0].clone();
    client.borrow_mut().completed = Some((
        ok(""),
        ParsedDeviceScanResponse {
            id: "wrong".into(),
            status: "created".into(),
            ..Default::default()
        },
    ));
    controller.tick(2100);
    assert_eq!(controller.ring_count(), 1);
    controller.tick(12_000);
    assert_eq!(client.borrow().send_order, vec![id.clone(), id.clone()]);
    client.borrow_mut().completed = Some((
        ok(""),
        ParsedDeviceScanResponse {
            id,
            status: "duplicate".into(),
            ..Default::default()
        },
    ));
    controller.tick(12_100);
    assert_eq!(controller.ring_count(), 0);
}

#[test]
fn fast_upload_draws_only_the_result_even_at_the_progress_deadline() {
    paired_controller!(c, client, wifi, true, draws);
    client.borrow_mut().background = true;
    c.set_upload_progress_delay_ms(350);
    let initial = draws.get();
    c.on_barcode_line("4011", false, 2000);
    c.tick(2000);
    c.tick(2349);
    assert_eq!(draws.get(), initial);
    let id = client.borrow().send_order[0].clone();
    client.borrow_mut().completed = Some((
        ok(""),
        ParsedDeviceScanResponse {
            id,
            status: "created".into(),
            known: true,
            ..Default::default()
        },
    ));
    c.tick(2350);
    assert_eq!(draws.get(), initial + 1);
    assert_eq!(c.ui_screen(), UiScreen::S3ScanResult);
    assert_eq!(c.ring_count(), 0);
    c.tick(2400);
    assert_eq!(draws.get(), initial + 1);
}

#[test]
fn slow_upload_draws_progress_once_then_draws_the_result() {
    paired_controller!(c, client, wifi, true, draws);
    client.borrow_mut().background = true;
    c.set_upload_progress_delay_ms(350);
    let initial = draws.get();
    c.on_barcode_line("4011", false, 2000);
    c.tick(2000);
    c.tick(2350);
    c.tick(2900);
    assert_eq!(draws.get(), initial + 1);
    assert_eq!(c.ui_screen(), UiScreen::S5OfflineBuffered);
    let id = client.borrow().send_order[0].clone();
    client.borrow_mut().completed = Some((
        ok(""),
        ParsedDeviceScanResponse {
            id,
            status: "created".into(),
            known: true,
            ..Default::default()
        },
    ));
    c.tick(3000);
    assert_eq!(draws.get(), initial + 2);
    assert_eq!(c.ui_screen(), UiScreen::S3ScanResult);
}

#[test]
fn offline_capture_and_failed_upload_show_the_pending_scan_immediately() {
    for online in [false, true] {
        paired_controller!(c, client, wifi, online, draws);
        wifi.borrow_mut().connected = online;
        client.borrow_mut().background = true;
        c.set_upload_progress_delay_ms(350);
        let initial = draws.get();
        c.on_barcode_line("4011", false, 2000);
        c.tick(2000);
        if online {
            assert_eq!(draws.get(), initial);
            client.borrow_mut().completed = Some((HttpCallResult::default(), Default::default()));
            c.tick(2050);
        }
        assert_eq!(draws.get(), initial + 1);
        assert_eq!(c.ui_screen(), UiScreen::S5OfflineBuffered);
        assert_eq!(c.ring_count(), 1);
    }
}

#[test]
fn a_second_capture_shows_the_backlog_without_waiting_for_the_first_reply() {
    paired_controller!(c, client, wifi, true, draws);
    client.borrow_mut().background = true;
    c.set_upload_progress_delay_ms(350);
    let initial = draws.get();
    c.on_barcode_line("4011", false, 2000);
    c.tick(2000);
    assert_eq!(draws.get(), initial);
    c.on_barcode_line("4012", false, 2200);
    c.tick(2200);
    assert_eq!(draws.get(), initial + 1);
    assert_eq!(c.ring_count(), 2);
    assert_eq!(client.borrow().send_order.len(), 1);
    c.tick(2350);
    assert_eq!(draws.get(), initial + 1);
}

fn ack_next_upload(client: &Rc<RefCell<MockClient>>, index: usize) {
    let id = client.borrow().send_order[index].clone();
    client.borrow_mut().completed = Some((
        ok(""),
        ParsedDeviceScanResponse {
            id,
            status: "created".into(),
            known: true,
            ..Default::default()
        },
    ));
}

#[test]
fn saved_offline_screen_shows_the_real_count_and_leaves_when_the_queue_empties() {
    paired_controller!(controller, client, wifi, false; display);
    client.borrow_mut().background = true;
    controller.on_barcode_line("4011", false, 20_000);
    controller.on_barcode_line("4012", false, 20_500);
    assert_eq!(controller.ui_screen(), UiScreen::S5OfflineBuffered);
    assert_eq!(display.borrow().last.band3, "2 waiting to send");

    wifi.borrow_mut().connected = true;
    controller.tick(21_000);
    ack_next_upload(&client, 0);
    controller.tick(21_100);
    assert_eq!(controller.ring_count(), 1);
    assert_ne!(controller.ui_screen(), UiScreen::S8OfflineSent);
    let band3 = display.borrow().last.band3.clone();
    assert!(
        band3 == "1 waiting to send" || band3.starts_with("Sending 1"),
        "unexpected band3 after a partial drain: {band3}"
    );

    controller.tick(21_200);
    ack_next_upload(&client, 1);
    controller.tick(21_300);
    assert_eq!(controller.ring_count(), 0);
    assert_ne!(controller.ui_screen(), UiScreen::S5OfflineBuffered);
}

#[test]
fn an_empty_queue_at_boot_shows_no_saved_offline_screen() {
    paired_controller!(controller, client, wifi, false);
    controller.tick(1_000);
    assert_eq!(controller.ring_count(), 0);
    assert_eq!(controller.ui_screen(), UiScreen::S2Idle);
    assert_ne!(controller.ui_screen(), UiScreen::S8OfflineSent);
    wifi.borrow_mut().connected = true;
    controller.tick(2_000);
    assert_eq!(controller.ui_screen(), UiScreen::S2Idle);
    assert!(client.borrow().send_order.is_empty());
}
