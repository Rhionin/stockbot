use esp_idf_svc::nvs::{EspDefaultNvs, EspDefaultNvsPartition};
use stockbot_scanner_core::{slot_queue::Slots, RingIoError};
use RingIoError::IoFailed;

pub struct AtomSlots(Option<EspDefaultNvs>);

impl AtomSlots {
    pub fn open(partition: EspDefaultNvsPartition) -> Self {
        // Bench scans keep their own queue, so a later real build never uploads them.
        let namespace = if cfg!(atom_direct) { "atom_queue" } else { "live_queue" };
        Self(EspDefaultNvs::new(partition, namespace, true).ok())
    }

    fn nvs(&mut self) -> Result<&mut EspDefaultNvs, RingIoError> {
        self.0.as_mut().ok_or(IoFailed)
    }
}

impl Slots for AtomSlots {
    fn retire(&mut self, slot: u8) {
        if let Some(nvs) = self.0.as_mut() {
            if nvs.remove(&format!("q{slot}")).is_err() {
                log::warn!("Queue slot cleanup deferred until reuse");
            }
        }
    }

    fn index(&mut self) -> Result<Option<u64>, RingIoError> {
        self.nvs()?.get_u64("live").map_err(|_| IoFailed)
    }
    fn publish(&mut self, value: u64) -> Result<(), RingIoError> {
        // set_u64 commits directly. set_blob erases its target first in esp-idf-svc 0.51.
        self.nvs()?.set_u64("live", value).map_err(|_| IoFailed)
    }
    fn read(&mut self, slot: u8) -> Result<Option<Vec<u8>>, RingIoError> {
        let mut buf = [0; 80];
        self.nvs()?
            .get_blob(&format!("q{slot}"), &mut buf)
            .map(|v| v.map(<[u8]>::to_vec))
            .map_err(|_| IoFailed)
    }
    fn stage(&mut self, slot: u8, bytes: &[u8]) -> Result<(), RingIoError> {
        self.nvs()?
            .set_blob(&format!("q{slot}"), bytes)
            .map_err(|_| IoFailed)
    }
}
