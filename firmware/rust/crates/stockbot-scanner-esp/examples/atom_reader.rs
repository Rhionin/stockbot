//! Isolated USB-powered AtomS3 Lite and U173 test. No Wi-Fi, NVS, or inventory writes.
#![forbid(unsafe_code)]

#[path = "../src/button_atoms3.rs"]
mod button_atoms3;
#[path = "../src/i2c_bus.rs"]
mod i2c_bus;

use esp_idf_svc::hal::{peripherals::Peripherals, reset::ResetReason};
use std::thread::sleep;
use std::time::{Duration, Instant};
use stockbot_scanner_core::{
    accept_with_duplicate_cooldown, classify_barcode, u173, BarcodeKind, Direction,
    DuplicateCooldownState, OperationalState,
};

fn main() {
    esp_idf_svc::sys::link_patches();
    esp_idf_svc::log::EspLogger::initialize_default();
    let worker = std::thread::Builder::new()
        .stack_size(12288)
        .spawn(probe)
        .expect("reader thread");
    if let Err(error) = worker.join().expect("reader thread stopped") {
        println!("ATOM setup_failed {error}");
    }
}

fn probe() -> Result<(), esp_idf_svc::sys::EspError> {
    let start = Instant::now();
    let reason = ResetReason::get();
    let p = Peripherals::take()?;
    let button = button_atoms3::AtomS3Button::new(p.pins.gpio41)?;
    let mut bus = i2c_bus::EspI2cBus::new(p.i2c0, p.pins.gpio2, p.pins.gpio1)?;
    let mut version = None;
    let mut next_probe = 2000;
    let mut report_at = 0;
    let mut failures = 0u64;
    let mut detections = 0u64;
    let mut products = 0u64;
    // Keep the first two product labels and cooldown state in RAM, never on the console.
    let mut cooldown = DuplicateCooldownState::default();
    let mut labels = [String::new(), String::new()];
    let mut sequence = String::new();
    let mut accepted = 0u64;
    let mut first_ms = 0;
    let mut elapsed_ms = 0;
    let mut presses = 0u64;
    let mut pressed_since = None;
    let mut decoding = false;
    loop {
        let ms = start.elapsed().as_millis();
        let pressed = button.is_pressed();
        if pressed && pressed_since.is_none() {
            presses += 1;
            report_at = 0;
        }
        if !pressed {
            pressed_since = None;
        }
        let held = pressed && ms - *pressed_since.get_or_insert(ms) < 30_000;
        if version.is_none() && ms >= next_probe {
            // The v3 bridge initializes its engine on the first register access.
            let mut id = [0];
            if u173::read_reg(&mut bus, u173::REG_FW_VERSION, &mut id).is_ok() {
                sleep(Duration::from_millis(100));
                version = u173::begin(&mut bus).ok().filter(|v| *v == id[0]);
            }
            if version.is_none() {
                failures += 1;
                next_probe = ms + 5000;
            }
            decoding = false;
        }
        if version.is_some() {
            let result = (|| {
                if decoding != held {
                    u173::set_decoding(&mut bus, held)?;
                    decoding = held;
                }
                u173::poll(&mut bus)
            })();
            match result {
                Ok(Some(code)) => {
                    detections += 1;
                    if classify_barcode(&code, OperationalState::Paired) == BarcodeKind::Product {
                        products += 1;
                        let seen_at = start.elapsed().as_millis() as u64;
                        if accept_with_duplicate_cooldown(
                            &mut cooldown,
                            &code,
                            Direction::StockOut,
                            seen_at,
                            false,
                        ) {
                            accepted += 1;
                            if accepted == 1 {
                                first_ms = seen_at;
                            }
                            elapsed_ms = seen_at - first_ms;
                            let label = match labels.iter().position(|s| s == &code || s.is_empty())
                            {
                                Some(i) => {
                                    if labels[i].is_empty() {
                                        labels[i] = code;
                                    }
                                    if i == 0 {
                                        'A'
                                    } else {
                                        'B'
                                    }
                                }
                                None => 'X',
                            };
                            if sequence.len() == 32 {
                                sequence.remove(0);
                            }
                            sequence.push(label);
                        }
                    }
                    report_at = 0;
                }
                Ok(None) => {}
                Err(_) => {
                    let _ = u173::set_decoding(&mut bus, false);
                    failures += 1;
                    version = None;
                    decoding = false;
                    next_probe = ms + 5000;
                }
            }
        }
        if ms >= report_at {
            println!("ATOM-LITE-U173 {} ms={ms} reset={reason:?} fw={version:?} button={pressed} auto={decoding} reads={detections} products={products} faults={failures} presses={presses} accepted={accepted} span_ms={elapsed_ms} seq={sequence}",
                env!("STOCKBOT_BUILD_SHA"));
            report_at = ms + 1000;
        }
        sleep(Duration::from_millis(20));
    }
}
