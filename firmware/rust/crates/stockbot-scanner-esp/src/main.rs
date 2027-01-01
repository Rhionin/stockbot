//! ESP32-S3 scanner firmware: the shared `ScannerController` on real clock, NVS, Wi-Fi and HTTPS.
//! The USB serial console stands in for the barcode reader on the U173 targets, and on the Symcode
//! AtomS3 target the log stands in for the screen, until the driver tickets (#741 to #747) land.

#![forbid(unsafe_code)]

#[cfg(feature = "bench-serial")]
mod bench;
#[cfg(feature = "atoms3lite_u173_bench")]
mod battery_atoms3;
#[cfg(feature = "atoms3lite_u173_bench")]
mod button_atoms3;
#[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
mod buttons_sticks3;
mod captive_portal;
mod clock;
#[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
mod display_sticks3;
#[cfg(feature = "atoms3lite_u173_bench")]
mod display_u120;
#[cfg(feature = "atoms3lite_u173_bench")]
mod feedback_atoms3;
mod http_client;
#[cfg(any(
    feature = "sticks3_u173",
    feature = "sticks3_u173_uart",
    feature = "atoms3lite_u173_bench"
))]
mod i2c_bus;
#[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
mod imu_sticks3;
mod marker;
#[cfg(feature = "atoms3lite_u173_bench")]
mod atom_queue;
mod nvs_store;
#[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
mod power_sticks3;
#[cfg(feature = "atoms3lite_symcode_hid")]
mod scanner_symcode;
#[cfg(any(feature = "sticks3_u173", feature = "atoms3lite_u173_bench"))]
mod scanner_u173;
#[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
mod speaker_sticks3;
mod wifi;

#[cfg(not(feature = "bench-serial"))]
compile_error!(
    "the bench-serial feature is required until the scanner, display, feedback, power and portal \
     drivers (#741 to #745) replace the serial stand-ins"
);

use std::hash::{BuildHasher, Hasher};
use std::time::Duration;

use stockbot_scanner_core::brownout_log;
#[cfg(any(
    feature = "sticks3_u173",
    feature = "sticks3_u173_uart",
    feature = "atoms3lite_u173_bench"
))]
use stockbot_scanner_core::buttons::{self, ButtonPoller};
use stockbot_scanner_core::diagnostics::DiagnosticCode;
use stockbot_scanner_core::power_trial::Trial;
use stockbot_scanner_core::telemetry::{BenchCommand, BuildInfo};
use stockbot_scanner_core::{fw_target, ClockHal, RingBuffer, ScannerController};

/// TLS handshakes need more stack than the main task has.
const CONTROLLER_STACK_BYTES: usize = 32 * 1024;
const LOOP_PERIOD: Duration = Duration::from_millis(5);

fn save_bench_load(
    nvs: &mut esp_idf_svc::nvs::EspNvs<esp_idf_svc::nvs::NvsDefault>,
    (reread_s, muted): (u32, bool),
) {
    if nvs.set_u32("reread_s", reread_s).is_err() || nvs.set_u8("mute", muted.into()).is_err() {
        log::warn!("bench: load settings not saved");
    }
}

#[cfg(feature = "atoms3lite_u173_bench")]
const LOAD_KEY: &str = "load";

/// A scan load armed for this cold start. It is forgotten as it starts, so a restart part-way
/// through ends it rather than looping.
#[cfg(feature = "atoms3lite_u173_bench")]
fn take_armed_load(
    nvs: &mut esp_idf_svc::nvs::EspNvs<esp_idf_svc::nvs::NvsDefault>,
) -> Option<stockbot_scanner_core::scan_load::LoadPlan> {
    use esp_idf_svc::hal::reset::ResetReason;
    if ResetReason::get() != ResetReason::PowerOn {
        return None;
    }
    let mut buffer = [0u8; 64];
    let text = nvs.get_str(LOAD_KEY, &mut buffer).ok().flatten()?;
    let plan = stockbot_scanner_core::scan_load::LoadPlan::decode(text)?;
    nvs.remove(LOAD_KEY).is_ok().then_some(plan)
}

type PowerNvs = esp_idf_svc::nvs::EspNvs<esp_idf_svc::nvs::NvsDefault>;
const BROWNOUT_KEY: &str = "brownouts";

fn stored_brownouts(nvs: &PowerNvs) -> String {
    let mut buffer = [0u8; 1024];
    nvs.get_str(BROWNOUT_KEY, &mut buffer)
        .ok()
        .flatten()
        .unwrap_or_default()
        .to_owned()
}

/// Keeps what the device was doing if a brownout ended the last run.
fn record_brownout(nvs: &mut PowerNvs, before_reset: Option<brownout_log::Activity>) {
    use esp_idf_svc::hal::reset::ResetReason;
    let Some(activity) = before_reset else {
        return;
    };
    log::info!("power: before this reset: {}", activity.to_json());
    if ResetReason::get() != ResetReason::Brownout {
        return;
    }
    let log = brownout_log::append(&stored_brownouts(nvs), activity);
    if nvs.set_str(BROWNOUT_KEY, &log).is_err() {
        log::warn!("power: brownout record not saved");
    }
}

fn print_brownouts(nvs: &PowerNvs) {
    let entries: Vec<String> = brownout_log::entries(&stored_brownouts(nvs))
        .into_iter()
        .map(brownout_log::Activity::to_json)
        .collect();
    println!(
        "TLM {{\"t\":\"brownouts\",\"entries\":[{}]}}",
        entries.join(",")
    );
}

// Opt-in only. A reboot always disarms the load, even after a brownout.
const MATRIX: bool = cfg!(all(bench_ca, feature = "sticks3_u173"))
    && cfg!(matrix_load);
thread_local! {
    static MODE: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
    static READY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

type BenchNvs = esp_idf_svc::nvs::EspNvs<esp_idf_svc::nvs::NvsDefault>;

#[cfg(feature = "sticks3_u173")]
fn restore_charger(nvs: &mut BenchNvs, bus: &mut dyn stockbot_scanner_core::i2c::I2cBus) -> bool {
    use stockbot_scanner_core::m5pm1;
    // Keep the recovery marker until the hardware has acknowledged the restore.
    if !(0..3).any(|_| m5pm1::set_charging_enabled(bus, true).is_ok()) {
        return false;
    }
    nvs.set_u8("chg_restore", 0).is_ok()
}

fn stored_trial(nvs: &BenchNvs) -> Trial {
    let mut buffer = [0u8; 64];
    Trial::decode(
        nvs.get_str("trial", &mut buffer)
            .ok()
            .flatten()
            .unwrap_or_default(),
    )
}

fn selected_target_id() -> &'static str {
    if cfg!(feature = "sticks3_u173") {
        "sticks3_u173"
    } else if cfg!(feature = "sticks3_u173_uart") {
        "sticks3_u173_uart"
    } else if cfg!(feature = "atoms3lite_u173_bench") {
        "atoms3lite_u173_bench"
    } else if cfg!(feature = "atoms3lite_symcode_hid") {
        "atoms3lite_symcode_hid"
    } else {
        "unknown"
    }
}

fn main() {
    esp_idf_svc::sys::link_patches();
    esp_idf_svc::log::EspLogger::initialize_default();

    // Keep the rodata marker through LTO even without `no_mangle`.
    std::hint::black_box(marker::embedded_bytes());

    let target = selected_target_id();
    let marker_text = fw_target::marker_text(target).unwrap_or_default();
    log::info!(
        "stockbot-scanner-esp boot; version={}; target={target}; marker={marker_text}",
        env!("CARGO_PKG_VERSION")
    );

    let worker = std::thread::Builder::new()
        .name("controller".to_owned())
        .stack_size(CONTROLLER_STACK_BYTES)
        .spawn(run)
        .expect("spawn the controller thread");
    match worker.join() {
        Ok(Ok(())) => {}
        Ok(Err(err)) => log::error!("controller stopped: {err}"),
        Err(_) => log::error!("controller thread panicked"),
    }
    // Returning from main would leave a dead image running; park instead so the log stays readable.
    loop {
        std::thread::sleep(Duration::from_secs(60));
    }
}

#[cfg(feature = "bench-serial")]
fn run() -> Result<(), esp_idf_svc::sys::EspError> {
    use esp_idf_svc::eventloop::EspSystemEventLoop;
    use esp_idf_svc::hal::peripherals::Peripherals;
    use esp_idf_svc::nvs::EspDefaultNvsPartition;

    let peripherals = Peripherals::take()?;
    let sysloop = EspSystemEventLoop::take()?;
    #[cfg(not(feature = "atoms3lite_u173_bench"))]
    let nvs_partition = EspDefaultNvsPartition::take()?;
    // The AtomS3 keeps unsent scans in NVS, so a startup error must not reinitialise it.
    #[cfg(feature = "atoms3lite_u173_bench")]
    let nvs_partition = EspDefaultNvsPartition::take_with(false)?;

    // Read before anything notes new activity.
    let before_reset = stockbot_flash_storage::crumb::take();
    let mut power_nvs = esp_idf_svc::nvs::EspNvs::new(nvs_partition.clone(), "power", true)?;
    record_brownout(&mut power_nvs, before_reset);

    let clock = clock::BootClock::new();
    let mut bench_nvs = esp_idf_svc::nvs::EspNvs::new(nvs_partition.clone(), "bench", true)?;
    #[cfg(feature = "atoms3lite_u173_bench")]
    let slots = atom_queue::AtomSlots::open(nvs_partition.clone());
    let mut nvs = nvs_store::EspNvsStore::open(nvs_partition)?;
    let radio = wifi::Radio::new(peripherals.modem, sysloop)?;
    let mut wifi = wifi::EspWifiStation::new(radio.clone());
    let mac = wifi.mac_string();
    let mut client = http_client::EspDeviceClient::new();
    let (serial_scanner, bench_commands) = bench::SerialScanner::spawn().map_err(|err| {
        log::error!("serial scanner thread failed to start: {err}");
        esp_idf_svc::sys::EspError::from_infallible::<{ esp_idf_svc::sys::ESP_FAIL }>()
    })?;
    // The U173 uses Grove I2C. ScannerU173 owns its boost converter.
    #[cfg(feature = "sticks3_u173")]
    let mut scanner = scanner_u173::ScannerU173::new(
        i2c_bus::EspI2cBus::new(
            peripherals.i2c0,
            peripherals.pins.gpio9,
            peripherals.pins.gpio10,
        )?,
        serial_scanner,
    );
    // On the AtomS3 the A162 hub carries the U173 reader and the U120 screen on one Grove I2C bus
    // (port 0, SDA GPIO2, SCL GPIO1), powered from USB, so both can start at once.
    #[cfg(feature = "atoms3lite_u173_bench")]
    let grove_bus = stockbot_scanner_core::i2c::SharedI2cBus::new(i2c_bus::EspI2cBus::new(
        peripherals.i2c0,
        peripherals.pins.gpio2,
        peripherals.pins.gpio1,
    )?);
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut scanner = scanner_u173::ScannerU173::new(grove_bus.clone(), serial_scanner);
    // The Symcode dongle takes over the AtomS3's USB-C port in host mode (#748).
    #[cfg(feature = "atoms3lite_symcode_hid")]
    let mut scanner = scanner_symcode::SymcodeScanner::new(serial_scanner);
    #[cfg(not(any(
        feature = "sticks3_u173",
        feature = "atoms3lite_u173_bench",
        feature = "atoms3lite_symcode_hid"
    )))]
    let mut scanner = serial_scanner;
    // The StickS3 screen starts on first use, after the power chip has switched the LCD on.
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let mut display = display_sticks3::Sticks3Display::new(display_sticks3::DisplayPeripherals {
        spi: peripherals.spi3,
        sclk: peripherals.pins.gpio40,
        mosi: peripherals.pins.gpio39,
        cs: peripherals.pins.gpio41,
        dc: peripherals.pins.gpio45,
        rst: peripherals.pins.gpio21,
        backlight_pin: peripherals.pins.gpio38,
        backlight_timer: peripherals.ledc.timer0,
        backlight_channel: peripherals.ledc.channel0,
    });
    #[cfg(feature = "atoms3lite_u173_bench")]
    let forced_light = std::rc::Rc::new(std::cell::Cell::new(None));
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut display = display_u120::U120Display::new(grove_bus, forced_light.clone());
    #[cfg(not(any(
        feature = "sticks3_u173",
        feature = "sticks3_u173_uart",
        feature = "atoms3lite_u173_bench"
    )))]
    let mut display = bench::LogDisplay::default();
    // The StickS3 internal bus (SDA GPIO47, SCL GPIO48) carries the power chip, the IMU and the
    // speaker codec.
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let internal_bus = i2c_bus::SharedI2cBus(std::rc::Rc::new(std::cell::RefCell::new(
        i2c_bus::EspI2cBus::new(
            peripherals.i2c1,
            peripherals.pins.gpio47,
            peripherals.pins.gpio48,
        )?,
    )));
    // The amplifier enable survives an ESP32 reset, so clear it before anything else can make a
    // noise. The power chip may not answer the first transfer after being idle.
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    {
        let mut bus = internal_bus.clone();
        let off = (0..3).any(|_| {
            let sent = stockbot_scanner_core::m5pm1::set_speaker_amp(&mut bus, false).is_ok();
            if !sent {
                std::thread::sleep(Duration::from_millis(2));
            }
            sent
        });
        log::info!("speaker: amplifier off at boot = {off}");
    }
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let speaker = std::cell::RefCell::new(speaker_sticks3::Sticks3Speaker::new(
        internal_bus.clone(),
        speaker_sticks3::SpeakerPeripherals {
            i2s: peripherals.i2s0,
            mclk: peripherals.pins.gpio18,
            bclk: peripherals.pins.gpio17,
            ws: peripherals.pins.gpio15,
            dout: peripherals.pins.gpio14,
        },
    )?);
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let mut feedback = speaker_sticks3::SpeakerFeedback(&speaker);
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut feedback =
        feedback_atoms3::LedFeedback::new(peripherals.rmt.channel0, peripherals.pins.gpio35);
    #[cfg(not(any(
        feature = "sticks3_u173",
        feature = "sticks3_u173_uart",
        feature = "atoms3lite_u173_bench"
    )))]
    let mut feedback = bench::LogFeedback;
    #[cfg(feature = "sticks3_u173")]
    {
        let mut bus = internal_bus.clone();
        scanner.attach_supply(Box::new(move |on| {
            (0..3).any(|_| stockbot_scanner_core::m5pm1::set_ext_output(&mut bus, on).is_ok())
        }));
    }
    #[cfg(feature = "sticks3_u173")]
    let mut restore_pending = bench_nvs.get_u8("chg_restore").ok().flatten() == Some(1);
    #[cfg(feature = "sticks3_u173")]
    if restore_pending {
        restore_pending = !restore_charger(&mut bench_nvs, &mut internal_bus.clone());
    }
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let mut imu = imu_sticks3::Sticks3Imu::new(internal_bus.clone());
    // BtnA (GPIO11) is the trigger and BtnB (GPIO12) the mode button. The AtomS3 Lite has one
    // button (GPIO41) that is both.
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let sticks3_buttons =
        buttons_sticks3::Sticks3Buttons::new(buttons_sticks3::ButtonPeripherals {
            trigger: peripherals.pins.gpio11,
            mode: peripherals.pins.gpio12,
        })?;
    #[cfg(feature = "atoms3lite_u173_bench")]
    let atoms3_button = button_atoms3::AtomS3Button::new(peripherals.pins.gpio41)?;
    #[cfg(any(
        feature = "sticks3_u173",
        feature = "sticks3_u173_uart",
        feature = "atoms3lite_u173_bench"
    ))]
    let mut button_poller = ButtonPoller::new();
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut one_button = buttons::OneButton::default();
    #[cfg(any(
        feature = "sticks3_u173",
        feature = "sticks3_u173_uart",
        feature = "atoms3lite_u173_bench"
    ))]
    let mut button_events = Vec::new();
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    let mut power = power_sticks3::Sticks3Power::new(internal_bus.clone());
    // The AtomS3's battery base only tells its cell voltage, on GPIO8.
    #[cfg(feature = "atoms3lite_u173_bench")]
    let battery_reading = battery_atoms3::Reading::default();
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut battery = battery_atoms3::AtomBattery::new(
        peripherals.adc1,
        peripherals.pins.gpio8,
        battery_reading.clone(),
    )
    .map_err(|error| log::warn!("battery: not readable: {error}"))
    .ok();
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut power = battery_atoms3::AtomPower(battery_reading.clone());
    #[cfg(not(any(
        feature = "sticks3_u173",
        feature = "sticks3_u173_uart",
        feature = "atoms3lite_u173_bench"
    )))]
    let mut power = bench::FixedPower;
    let fault_signals = stockbot_scanner_core::diagnostics::FaultSignals::default();
    #[cfg(any(feature = "sticks3_u173", feature = "atoms3lite_u173_bench"))]
    scanner.set_fault_signals(fault_signals.clone());
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    {
        display.set_fault_signals(fault_signals.clone());
        power.set_fault_signals(fault_signals.clone());
        imu.set_fault_signals(fault_signals.clone());
        speaker
            .borrow_mut()
            .set_fault_signals(fault_signals.clone());
    }
    let mut portal = captive_portal::EspCaptivePortal::new(radio.clone());
    #[cfg(feature = "atoms3lite_u173_bench")]
    let (storage, storage_state) = (
        stockbot_scanner_core::slot_queue::SlotQueue::new(slots),
        stockbot_scanner_core::telemetry::StorageState::Mounted,
    );
    #[cfg(not(feature = "atoms3lite_u173_bench"))]
    let storage = stockbot_flash_storage::PersistentRing::open().unwrap_or_else(|error| {
        log::error!("Offline storage unavailable; scans will be refused: {error}");
        stockbot_flash_storage::PersistentRing::unavailable()
    });
    #[cfg(not(feature = "atoms3lite_u173_bench"))]
    let storage_state = storage.state();
    let mut ring = RingBuffer::new(storage);
    // One line per telemetry record, in the schema the heartbeat sends.
    let mut trace = |line: &str| println!("TLM {line}");

    let mut controller = ScannerController::new(
        &mut scanner,
        &mut display,
        &mut feedback,
        &mut power,
        &mut nvs,
        &mut portal,
        &mut client,
        &mut wifi,
        &mut ring,
    );
    controller.set_hub_version(env!("CARGO_PKG_VERSION"));
    controller.set_fault_signals(fault_signals);
    controller.set_reset_reason(reset_diagnostic(esp_idf_svc::hal::reset::ResetReason::get()));
    controller.set_build_info(BuildInfo::new(
        env!("CARGO_PKG_VERSION"),
        env!("STOCKBOT_BUILD_SHA"),
        selected_target_id(),
    ));
    controller.set_storage_state(storage_state);
    controller.set_trace(&mut trace);
    // The AtomS3 is carried and aimed by hand: it reads only while its button is held, and a fast
    // reply draws the result without a progress screen first (experiments 020 and 021).
    #[cfg(feature = "atoms3lite_u173_bench")]
    {
        controller.set_trigger_only(true);
        controller.set_upload_progress_delay_ms(350);
    }
    controller.on_free_heap(stockbot_flash_storage::min_free_heap());
    #[cfg(feature = "atoms3lite_u173_bench")]
    if let Some(mv) = battery.as_mut().and_then(|b| b.sample(clock.now_ms())) {
        controller.on_battery_mv(mv);
    }
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut load = take_armed_load(&mut bench_nvs).map(|plan| {
        log::info!("bench: load of {} scans starting", plan.scans());
        stockbot_scanner_core::scan_load::LoadRun::start(plan, clock.now_ms())
    });
    // std seeds `RandomState` from the hardware RNG on ESP-IDF.
    let nonce = std::hash::RandomState::new().build_hasher().finish() as u32;
    // Kept in flash so a brownout restart does not end an experiment's load.
    let mut bench_load = (
        bench_nvs.get_u32("reread_s").ok().flatten().unwrap_or(0),
        bench_nvs.get_u8("mute").ok().flatten() == Some(1),
    );
    // Muted on the AtomS3: successful scans need no signal, and its error signal is not built yet.
    if MATRIX || cfg!(feature = "atoms3lite_u173_bench") { bench_load = (0, true); }
    log::info!("bench: reread_s={} mute={}", bench_load.0, bench_load.1);
    controller.bench_set_load(bench_load.0, bench_load.1);
    let mut press = (0u32, 0u32);
    let mut press_down = false;
    let mut expires = 0;
    let mut reconnect_after_stop = false;
    let mut pending_radio_off = None;
    #[cfg(feature = "sticks3_u173")]
    let mut report_at = 0;
    #[cfg(feature = "atoms3lite_u173_bench")]
    let mut atom_report_at = 0;
    controller.begin(clock.now_ms(), nonce, &mac);
    #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
    imu.begin();

    loop {
        let now_ms = clock.now_ms();
        stockbot_flash_storage::crumb::set_uptime(now_ms as u32);
        #[cfg(any(
            feature = "sticks3_u173",
            feature = "sticks3_u173_uart",
            feature = "atoms3lite_u173_bench"
        ))]
        {
            #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
            let (trigger_pressed, mode_pressed) = sticks3_buttons.read_pressed();
            #[cfg(feature = "atoms3lite_u173_bench")]
            let (trigger_pressed, mode_pressed) = one_button.split(atoms3_button.is_pressed());
            button_events.clear();
            button_poller.sample(now_ms, trigger_pressed, mode_pressed, &mut button_events);
            for event in button_events.iter().copied() {
                buttons::dispatch(&mut controller, event, now_ms);
            }
        }
        #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
        {
            if let Some(accel_mg) = imu.sample(now_ms) {
                controller.on_accel_sample(accel_mg, now_ms);
            }
        }
        if now_ms >= expires {
            press = (0, 0);
            if pending_radio_off.take().is_some() || matches!(MODE.get(), b'B' | b'D' | b'F') {
                reconnect_after_stop = true;
            }
            MODE.set(0);
        }
        while let Ok(command) = bench_commands.try_recv() {
            if MATRIX && !matches!(command, BenchCommand::Matrix(_) | BenchCommand::Telemetry | BenchCommand::Screen) {
                continue;
            }
            match command {
                BenchCommand::Scan(code) => controller.on_barcode_line(&code, false, now_ms),
                BenchCommand::Wifi(on) => controller.bench_set_wifi(on, now_ms),
                BenchCommand::Cue(cue) => controller.bench_play(cue),
                BenchCommand::Telemetry => {
                    controller.trace_telemetry(now_ms);
                    print_brownouts(&power_nvs);
                    println!("TLM {}", stored_trial(&bench_nvs).to_json());
                }
                BenchCommand::Screen => controller.trace_screen(now_ms),
                #[cfg(not(feature = "atoms3lite_u173_bench"))]
                BenchCommand::Light(_) => log::warn!("bench: no light override on this target"),
                #[cfg(feature = "atoms3lite_u173_bench")]
                BenchCommand::Light(level) => {
                    forced_light.set(level);
                    log::info!("bench: screen light {level:?}");
                }
                #[cfg(not(feature = "atoms3lite_u173_bench"))]
                BenchCommand::Load(_) => log::warn!("bench: no unattended load on this target"),
                #[cfg(feature = "atoms3lite_u173_bench")]
                BenchCommand::Load(Some(plan)) => {
                    match bench_nvs.set_str(LOAD_KEY, &plan.encode()) {
                        Ok(()) => log::info!(
                            "bench: load of {} scans armed for the next power-on",
                            plan.scans()
                        ),
                        Err(error) => log::warn!("bench: load not saved: {error}"),
                    }
                }
                #[cfg(feature = "atoms3lite_u173_bench")]
                BenchCommand::Load(None) => {
                    load = None;
                    if let Err(error) = bench_nvs.remove(LOAD_KEY) {
                        log::warn!("bench: load not cleared: {error}");
                    } else {
                        log::info!("bench: load cancelled");
                    }
                }
                BenchCommand::Server(url) => {
                    if controller.bench_set_server(&url) {
                        log::info!("bench: server changed; restarting to pair");
                        controller.checkpoint_telemetry(now_ms);
                        esp_idf_svc::hal::reset::restart();
                    }
                    log::warn!("bench: scans are waiting; server not changed");
                }
                BenchCommand::Reread(seconds) => {
                    bench_load.0 = seconds;
                    save_bench_load(&mut bench_nvs, bench_load);
                    controller.bench_set_load(bench_load.0, bench_load.1);
                }
                BenchCommand::Mute(muted) => {
                    bench_load.1 = muted;
                    save_bench_load(&mut bench_nvs, bench_load);
                    controller.bench_set_load(bench_load.0, bench_load.1);
                }
                BenchCommand::Press { hold_s, every_s } => {
                    press = (hold_s, every_s);
                    expires = now_ms + 2_400_000;
                    log::info!("bench: press {hold_s} s every {every_s} s");
                }
                BenchCommand::Trial(_) => log::warn!("bench: restart trial retired"),
                BenchCommand::Matrix(mode) => {
                    if !MATRIX || (mode != 0 && (MODE.get() != 0 || pending_radio_off.is_some() || reconnect_after_stop)) {
                        continue;
                    }
                    #[cfg(feature = "sticks3_u173")]
                    if mode != 0 && restore_pending { continue; }
                    if matches!(mode, b'B' | b'D' | b'F') {
                        #[cfg(feature = "sticks3_u173")]
                        if mode == b'F' {
                            use stockbot_scanner_core::m5pm1;
                            let mut bus = internal_bus.clone();
                            if m5pm1::usb_charge_state(&mut bus) != Ok((true, true))
                                || m5pm1::ext_output_enabled(&mut bus) != Ok(false)
                                || bench_nvs.set_u8("chg_restore", 1).is_err() {
                                continue;
                            }
                            restore_pending = true;
                            if m5pm1::set_charging_enabled(&mut bus, false).is_err() { continue; }
                        }
                        controller.bench_set_wifi(false, now_ms);
                        if radio.borrow_mut().bench_stop().is_err() {
                            controller.bench_set_wifi(true, now_ms);
                            continue;
                        }
                        pending_radio_off = Some((mode, 0u8));
                        expires = now_ms + 20_000;
                        continue;
                    } else if pending_radio_off.take().is_some() || matches!(MODE.get(), b'B' | b'D' | b'F') {
                        reconnect_after_stop = true;
                    }
                    MODE.set(mode);
                    expires = now_ms + 145_000;
                }
                BenchCommand::Reboot => {
                    controller.checkpoint_telemetry(now_ms);
                    esp_idf_svc::hal::reset::restart();
                }
            }
        }
        let press_wanted = press.1 > 0
            && now_ms % (u64::from(press.1) * 1000) < u64::from(press.0) * 1000;
        if press_wanted != press_down {
            press_down = press_wanted;
            controller.on_trigger_button_changed(press_down, now_ms);
        }
        #[cfg(feature = "atoms3lite_u173_bench")]
        {
            use stockbot_scanner_core::scan_load::LoadStep;
            match load.as_mut().and_then(|run| run.tick(now_ms)) {
                Some(LoadStep::Press) => controller.on_trigger_button_changed(true, now_ms),
                Some(LoadStep::Scan(code)) => controller.on_barcode_line(&code, false, now_ms),
                Some(LoadStep::Release) => controller.on_trigger_button_changed(false, now_ms),
                None => {}
            }
            if let Some(mv) = battery.as_mut().and_then(|b| b.sample(now_ms)) {
                controller.on_battery_mv(mv);
            }
        }
        controller.tick(now_ms);
        controller.settle_screen_timer(clock.now_ms());
        #[cfg(feature = "atoms3lite_u173_bench")]
        if now_ms >= atom_report_at {
            println!("ATOM-DIRECT {} {nonce:08x} ms={now_ms} wifi={} reader={} state={:?} waiting={} queue=nvs batt_mv={}",
                env!("STOCKBOT_BUILD_SHA"), radio.borrow().bench_state(), READY.get(),
                controller.operational_state(), controller.ring_count(),
                battery_reading.get().unwrap_or(0));
            atom_report_at = now_ms + 1000;
        }
        #[cfg(feature = "sticks3_u173")]
        if restore_pending && MODE.get() == 0 && pending_radio_off.is_none()
            && stockbot_flash_storage::crumb::flag(brownout_log::SUPPLY_KNOWN)
            && !stockbot_flash_storage::crumb::flag(brownout_log::SUPPLY) {
            restore_pending = !restore_charger(&mut bench_nvs, &mut internal_bus.clone());
        }
        if reconnect_after_stop && stockbot_flash_storage::crumb::flag(brownout_log::SUPPLY_KNOWN)
            && !stockbot_flash_storage::crumb::flag(brownout_log::SUPPLY) {
            reconnect_after_stop = false;
            controller.bench_set_wifi(true, now_ms);
        }
        #[cfg(feature = "sticks3_u173")]
        if MATRIX && now_ms >= report_at {
            use stockbot_flash_storage::crumb;
            report_at = now_ms + 1000;
            let supply = match stockbot_scanner_core::m5pm1::ext_output_enabled(&mut internal_bus.clone()) {
                Ok(on) if crumb::flag(brownout_log::SUPPLY_KNOWN) && on == crumb::flag(brownout_log::SUPPLY) => u8::from(on),
                _ => 2,
            };
            println!("MATRIX {} {nonce:08x} {now_ms} {} {supply} {} {} {} {:?}",
                env!("STOCKBOT_BUILD_SHA"), MODE.get().max(b'0') as char, radio.borrow().bench_state(),
                u8::from(READY.get()), u8::from(crumb::flag(brownout_log::READER)),
                esp_idf_svc::hal::reset::ResetReason::get());
            let power = stockbot_scanner_core::m5pm1::usb_charge_state(&mut internal_bus.clone());
            if let Ok((usb, enabled)) = power {
                println!("CHARGER usb={} enabled={} restore={}", u8::from(usb), u8::from(enabled), u8::from(restore_pending));
            }
            if (MODE.get() == b'F' || matches!(pending_radio_off, Some((b'F', _))))
                && power != Ok((true, false)) {
                expires = now_ms;
                continue;
            }
            // Ensure a full ten seconds of verified radio-off idle before switching the boost.
            if let Some((mode, samples)) = pending_radio_off {
                if supply != 0 || radio.borrow().bench_state() != "off"
                    || crumb::flag(brownout_log::REQUEST | brownout_log::JOINING) {
                    pending_radio_off = Some((mode, 0));
                } else if samples >= 10 {
                    pending_radio_off = None;
                    MODE.set(mode);
                    expires = now_ms + 145_000;
                } else {
                    pending_radio_off = Some((mode, samples + 1));
                }
            }
        }
        #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
        speaker.borrow_mut().tick();
        #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
        let amp_changes = speaker.borrow_mut().take_amp_changes();
        #[cfg(any(feature = "sticks3_u173", feature = "sticks3_u173_uart"))]
        for on in amp_changes {
            controller.on_amp_changed(on, now_ms);
        }
        controller.on_free_heap(stockbot_flash_storage::min_free_heap());
        std::thread::sleep(LOOP_PERIOD);
    }
}

fn reset_diagnostic(reason: esp_idf_svc::hal::reset::ResetReason) -> DiagnosticCode {
    use esp_idf_svc::hal::reset::ResetReason as R;
    match reason {
        R::PowerOn => DiagnosticCode::ResetPowerOn,
        R::ExternalPin => DiagnosticCode::ResetExternal,
        R::Software => DiagnosticCode::ResetSoftware,
        R::Panic => DiagnosticCode::ResetPanic,
        R::InterruptWatchdog => DiagnosticCode::ResetInterruptWatchdog,
        R::TaskWatchdog => DiagnosticCode::ResetTaskWatchdog,
        R::Watchdog => DiagnosticCode::ResetWatchdog,
        R::DeepSleep => DiagnosticCode::ResetDeepSleep,
        R::Brownout => DiagnosticCode::ResetBrownout,
        R::Sdio => DiagnosticCode::ResetSdio,
        R::USBPeripheral => DiagnosticCode::ResetUsb,
        R::JTAG => DiagnosticCode::ResetJtag,
        R::EfuseError => DiagnosticCode::ResetEfuse,
        R::PowerGlitch => DiagnosticCode::ResetPowerGlitch,
        R::CPULockup => DiagnosticCode::ResetCpuLockup,
        R::Unknown => DiagnosticCode::ResetUnknown,
    }
}
