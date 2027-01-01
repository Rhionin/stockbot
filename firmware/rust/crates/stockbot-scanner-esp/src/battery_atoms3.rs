//! The AtomS3 Lite's battery base: its cell voltage arrives on GPIO8 through a 2:1 divider. The
//! base cannot report charging or USB power, and the Atom cannot switch its Grove 5 V.

use std::{cell::Cell, rc::Rc};

use esp_idf_svc::hal::adc::{
    attenuation::DB_11,
    oneshot::{
        config::{AdcChannelConfig, Calibration},
        AdcChannelDriver, AdcDriver,
    },
    ADC1,
};
use esp_idf_svc::hal::gpio::Gpio8;
use esp_idf_svc::sys::EspError;
use stockbot_scanner_core::{battery, PowerHal, PowerStatus};

const SAMPLE_INTERVAL_MS: u64 = 1_000;
const SAMPLES: u32 = 16;

/// The last cell voltage read, shared with [`AtomPower`].
pub type Reading = Rc<Cell<Option<u16>>>;

pub struct AtomBattery {
    channel: AdcChannelDriver<'static, Gpio8, AdcDriver<'static, ADC1>>,
    reading: Reading,
    next_ms: u64,
}

impl AtomBattery {
    pub fn new(adc: ADC1, pin: Gpio8, reading: Reading) -> Result<Self, EspError> {
        let config = AdcChannelConfig {
            attenuation: DB_11,
            calibration: Calibration::Curve,
            ..Default::default()
        };
        Ok(Self {
            channel: AdcChannelDriver::new(AdcDriver::new(adc)?, pin, &config)?,
            reading,
            next_ms: 0,
        })
    }

    /// Reads once a second and returns the new cell voltage, if there is one.
    pub fn sample(&mut self, now_ms: u64) -> Option<u16> {
        if now_ms < self.next_ms {
            return None;
        }
        self.next_ms = now_ms + SAMPLE_INTERVAL_MS;
        let mut total = 0u32;
        for _ in 0..SAMPLES {
            total += u32::from(self.channel.read().ok()?);
        }
        let cell = battery::cell_millivolts(u16::try_from(total / SAMPLES).ok()?);
        self.reading.set(cell);
        cell
    }
}

pub struct AtomPower(pub Reading);

impl PowerHal for AtomPower {
    fn begin(&mut self) {}

    fn read(&self) -> PowerStatus {
        PowerStatus {
            vbus_present: true,
            battery_pct: self.0.get().map(battery::percent),
            charging: false,
        }
    }

    fn set_grove_power(&mut self, enabled: bool) {
        log::info!("power: grove power = {enabled}");
    }

    fn enter_deep_sleep_wake_on_button(&mut self) {
        log::info!("power: deep sleep requested (not built yet)");
    }
}
