//! Docked on USB power and paired, the reader scans hands-free; off the dock it returns to the
//! trigger (#457 item 2).

mod common;

use std::cell::RefCell;
use std::rc::Rc;

use common::controller_fakes::{
    MockClient, MockDisplay, MockFeedback, MockNvs, MockPortal, MockPower, MockScanner, MockWifi,
    SharedMockPower, SharedMockWifi,
};
use common::memory_ring_storage::MemoryRingStorage;
use stockbot_scanner_core::motion::MOTION_HOLD_MS;
use stockbot_scanner_core::{RingBuffer, ScannerController, DOCK_SUPPRESS_MS, RESCAN_COOLDOWN_MS};

struct Rig {
    scanner: MockScanner,
    power: Rc<RefCell<MockPower>>,
    paired: bool,
}

impl Rig {
    fn paired() -> Self {
        Self::with(true)
    }

    fn unprovisioned() -> Self {
        Self::with(false)
    }

    fn with(paired: bool) -> Self {
        Self {
            scanner: MockScanner::default(),
            power: Rc::new(RefCell::new(MockPower::default())),
            paired,
        }
    }

    fn set_vbus(&self, present: bool) {
        self.power.borrow_mut().status.vbus_present = present;
    }

    /// Boots a controller (offline Wi-Fi, so scans land in the ring) and runs `drive`.
    fn run(&mut self, drive: impl FnOnce(&mut ScannerController<'_, MemoryRingStorage>)) {
        let mut display = MockDisplay::default();
        let mut feedback = MockFeedback::default();
        let mut power = SharedMockPower(self.power.clone());
        let mut nvs = MockNvs::default();
        if self.paired {
            nvs.cfg.wifi_ssid = "Home".to_owned();
            nvs.cfg.device_token = "sbd_x".to_owned();
        }
        let mut portal = MockPortal::default();
        let mut client = MockClient::default();
        let mut wifi = MockWifi::default();
        let mut ring = RingBuffer::new(MemoryRingStorage::default());
        let mut controller = ScannerController::new(
            &mut self.scanner,
            &mut display,
            &mut feedback,
            &mut power,
            &mut nvs,
            &mut portal,
            &mut client,
            &mut wifi,
            &mut ring,
        );
        controller.begin(1000, 0, "");
        drive(&mut controller);
    }
}

#[test]
fn docking_turns_continuous_on_and_undocking_turns_it_off() {
    let mut rig = Rig::paired();
    let power = rig.power.clone();
    rig.run(|c| {
        c.tick(2000);
        power.borrow_mut().status.vbus_present = true;
        c.tick(3000);
        power.borrow_mut().status.vbus_present = false;
        c.tick(4000);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true, false]);
    assert!(!rig.scanner.continuous);
}

#[test]
fn boot_docked_and_paired_is_continuous_after_first_tick() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| c.tick(2000));
    assert_eq!(rig.scanner.continuous_calls, vec![true]);
}

#[test]
fn docked_but_unprovisioned_stays_manual() {
    let mut rig = Rig::unprovisioned();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.tick(3000);
    });
    assert!(rig.scanner.continuous_calls.is_empty());
    assert!(!rig.scanner.continuous);
}

#[test]
fn docked_trigger_press_and_release_stays_continuous() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.on_trigger_button_changed(true, 3000);
        c.on_trigger_button_changed(false, 3100);
        c.tick(3200);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true]);
    assert!(rig.scanner.continuous);
}

#[test]
fn undocked_trigger_press_is_continuous_until_release() {
    let mut rig = Rig::paired();
    rig.run(|c| {
        c.tick(2000);
        c.on_trigger_button_changed(true, 3000);
        c.on_trigger_button_changed(false, 3100);
        c.tick(3200);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true, false]);
    assert!(!rig.scanner.continuous);
}

#[test]
fn scan_within_dock_suppression_window_is_dropped() {
    let mut rig = Rig::paired();
    let power = rig.power.clone();
    rig.run(|c| {
        c.tick(2000);
        dock(&power, c, 5000);
        c.on_barcode_line("4011", false, 5000 + DOCK_SUPPRESS_MS - 1);
        assert_eq!(c.ring_count(), 0);
        c.on_barcode_line("4011", false, 5000 + DOCK_SUPPRESS_MS);
        assert_eq!(c.ring_count(), 1);
    });
}

#[test]
fn same_barcode_in_continuous_mode_counts_once_inside_cooldown() {
    let mut rig = Rig::paired();
    let power = rig.power.clone();
    rig.run(|c| {
        c.tick(2000);
        dock(&power, c, 5000);
        let t = 10_000;
        c.on_barcode_line("4011", false, t);
        c.on_barcode_line("4011", false, t + RESCAN_COOLDOWN_MS - 1);
        assert_eq!(c.ring_count(), 1);
        c.on_barcode_line("4011", false, t + 2 * RESCAN_COOLDOWN_MS - 1);
        assert_eq!(c.ring_count(), 2);
    });
}

#[test]
fn scan_within_undock_suppression_window_is_dropped() {
    let mut rig = Rig::paired();
    let power = rig.power.clone();
    rig.run(|c| {
        c.tick(2000);
        dock(&power, c, 5000);
        power.borrow_mut().status.vbus_present = false;
        c.tick(10_000);
        c.on_barcode_line("4011", false, 10_000 + DOCK_SUPPRESS_MS - 1);
        assert_eq!(c.ring_count(), 0);
        c.on_barcode_line("4011", false, 10_000 + DOCK_SUPPRESS_MS);
        assert_eq!(c.ring_count(), 1);
    });
}

const STILL_MG: [i32; 3] = [0, 0, 1000];
const SHAKEN_MG: [i32; 3] = [0, 0, 1080];

#[test]
fn docked_motion_pauses_hands_free_until_still_for_the_hold() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.on_accel_sample(STILL_MG, 3000);
        c.on_accel_sample(SHAKEN_MG, 3010);
        c.on_accel_sample(STILL_MG, 3020);
        c.tick(3010 + MOTION_HOLD_MS - 1);
        c.tick(3010 + MOTION_HOLD_MS);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true, false, true]);
    assert!(rig.scanner.continuous);
}

#[test]
fn docked_motion_drops_a_latched_read() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.on_accel_sample(SHAKEN_MG, 5000);
        c.on_barcode_line("4011", false, 5100);
        assert_eq!(c.ring_count(), 0);
        c.tick(5000 + MOTION_HOLD_MS);
        c.on_barcode_line("4011", false, 5000 + MOTION_HOLD_MS);
        assert_eq!(c.ring_count(), 1);
    });
}

#[test]
fn still_samples_keep_hands_free_on() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.on_accel_sample([0, 0, 1079], 5000);
        c.on_accel_sample([0, 0, 921], 5010);
        c.on_barcode_line("4011", false, 5020);
        assert_eq!(c.ring_count(), 1);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true]);
}

#[test]
fn trigger_still_scans_while_the_docked_board_moves() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.tick(2000);
        c.on_accel_sample(SHAKEN_MG, 5000);
        c.on_trigger_button_changed(true, 5010);
        c.on_barcode_line("4011", false, 5020);
        assert_eq!(c.ring_count(), 1);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true, false, true]);
}

#[test]
fn motion_off_the_dock_changes_nothing() {
    let mut rig = Rig::paired();
    rig.run(|c| {
        c.tick(2000);
        c.on_accel_sample(SHAKEN_MG, 5000);
        c.on_barcode_line("4011", false, 5010);
        assert_eq!(c.ring_count(), 1);
    });
    assert!(rig.scanner.continuous_calls.is_empty());
}

/// Docks through the controller's own tick, using the rig's shared power state.
fn dock(
    power: &Rc<RefCell<MockPower>>,
    c: &mut ScannerController<'_, MemoryRingStorage>,
    at_ms: u64,
) {
    power.borrow_mut().status.vbus_present = true;
    c.tick(at_ms);
}

#[test]
fn the_reader_waits_for_wifi_to_join_but_the_trigger_still_works() {
    let mut scanner = MockScanner::default();
    let mut display = MockDisplay::default();
    let mut feedback = MockFeedback::default();
    let mut power = MockPower::default();
    power.status.vbus_present = true;
    let mut nvs = MockNvs::default();
    nvs.cfg.wifi_ssid = "Home".to_owned();
    nvs.cfg.device_token = "sbd_x".to_owned();
    let mut portal = MockPortal::default();
    let mut client = MockClient::default();
    let wifi = Rc::new(RefCell::new(MockWifi::default()));
    let mut wifi_port = SharedMockWifi(wifi.clone());
    let mut ring = RingBuffer::new(MemoryRingStorage::default());
    wifi.borrow_mut().joining = true;
    {
        let mut controller = ScannerController::new(
            &mut scanner,
            &mut display,
            &mut feedback,
            &mut power,
            &mut nvs,
            &mut portal,
            &mut client,
            &mut wifi_port,
            &mut ring,
        );
        controller.begin(1000, 0, "");
        controller.tick(2000);
        controller.on_trigger_button_changed(true, 2100);
        controller.on_trigger_button_changed(false, 2200);
        wifi.borrow_mut().joining = false;
        controller.tick(3000);
    }
    // Nothing while joining except the held trigger, then hands-free.
    assert_eq!(scanner.continuous_calls, [true, false, true]);
}

#[test]
fn trigger_only_usb_reader_waits_for_a_press_and_stops_on_release() {
    let mut rig = Rig::paired();
    rig.set_vbus(true);
    rig.run(|c| {
        c.set_trigger_only(true);
        c.tick(2000);
        assert_ne!(
            c.ui_screen(),
            stockbot_scanner_core::UiScreen::S6DockReminder
        );
        c.on_trigger_button_changed(true, 3000);
        c.tick(3100);
        c.on_trigger_button_changed(false, 4000);
        c.tick(4100);
    });
    assert_eq!(rig.scanner.continuous_calls, vec![true, false]);
    assert!(!rig.scanner.continuous);
}

#[test]
fn trigger_only_counts_one_unit_across_a_long_decode_gap_until_a_new_press() {
    Rig::paired().run(|c| {
        c.set_trigger_only(true);
        c.on_trigger_button_changed(true, 2000);
        // Stationary U173 trace, including the 1525 ms gap that caused a second unit.
        for offset in [0, 461, 926, 1406, 1859, 2262, 2723, 3132, 3584, 5109] {
            c.on_barcode_line("4011", false, 2100 + offset);
        }
        assert_eq!(c.ring_count(), 1);
        c.on_trigger_button_changed(false, 7300);
        c.on_barcode_line("4011", false, 7301);
        assert_eq!(c.ring_count(), 1);
        c.on_trigger_button_changed(true, 7500);
        c.on_barcode_line("4011", false, 7501);
        assert_eq!(c.ring_count(), 2);
    });
}

#[test]
fn trigger_only_accepts_alternating_products_during_one_hold() {
    Rig::paired().run(|c| {
        c.set_trigger_only(true);
        c.on_trigger_button_changed(true, 2000);
        for (i, code) in ["4011", "4062"].into_iter().cycle().take(10).enumerate() {
            c.on_barcode_line(code, false, 2100 + i as u64 * 500);
            assert_eq!(c.ring_count(), i + 1);
        }
    });
}
