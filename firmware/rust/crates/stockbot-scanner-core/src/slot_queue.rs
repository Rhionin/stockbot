//! Power-loss boundary for a small NVS queue. Only the live bitmap publishes a
//! new slot. Never overwrite a live blob, even if the previous commit errored.
use crate::{crc32_ring_record, sbr1, RingIoError, RingScanRecord, RingStorage};
use RingIoError::IoFailed;

const LIMIT: usize = 60;
const LIVE: u64 = (1 << LIMIT) - 1;
const VERSION: u64 = 1 << LIMIT;

pub trait Slots {
    fn retire(&mut self, slot: u8);
    fn index(&mut self) -> Result<Option<u64>, RingIoError>;
    fn publish(&mut self, value: u64) -> Result<(), RingIoError>;
    fn read(&mut self, slot: u8) -> Result<Option<Vec<u8>>, RingIoError>;
    fn stage(&mut self, slot: u8, bytes: &[u8]) -> Result<(), RingIoError>;
}

pub struct SlotQueue<S> {
    slots: S,
    live: Option<u64>,
    // Keep the FIFO order independent of which physical slots were reused.
    order: Vec<(u64, u8, [u8; 36])>,
}

impl<S> SlotQueue<S> {
    pub fn new(slots: S) -> Self {
        Self {
            slots,
            live: None,
            order: Vec::new(),
        }
    }
}

impl<S: Slots> RingStorage for SlotQueue<S> {
    fn capacity(&self) -> usize {
        LIMIT
    }

    fn read_all(&mut self) -> Result<Vec<RingScanRecord>, RingIoError> {
        self.live = None;
        let index = self.slots.index()?;
        let live = index.unwrap_or(VERSION);
        if live & !LIVE != VERSION {
            return Err(IoFailed);
        }
        let mut loaded = Vec::new();
        for slot in 0..LIMIT as u8 {
            if live & (1 << slot) == 0 {
                // A missing index is only safe for a genuinely new queue.
                if index.is_none() && self.slots.read(slot)?.is_some() {
                    return Err(IoFailed);
                }
                continue;
            }
            let bytes = self.slots.read(slot)?.ok_or(IoFailed)?;
            if bytes.len() != 80 {
                return Err(IoFailed);
            }
            let seq = u64::from_le_bytes(bytes[..8].try_into().unwrap());
            let records = sbr1::decode(&bytes[8..]).map_err(|_| IoFailed)?;
            let [record] = records.as_slice() else {
                return Err(IoFailed);
            };
            if record.crc32 != crc32_ring_record(record) {
                return Err(IoFailed);
            }
            loaded.push((seq, slot, *record));
        }
        if index.is_none() {
            self.slots.publish(VERSION)?;
        }
        loaded.sort_unstable_by_key(|r| r.0);
        if loaded.windows(2).any(|w| w[0].0 == w[1].0) {
            return Err(IoFailed);
        }
        self.order = loaded
            .iter()
            .map(|(seq, s, r)| (*seq, *s, r.client_scan_id))
            .collect();
        self.live = Some(live);
        Ok(loaded.into_iter().map(|r| r.2).collect())
    }

    fn write_all(&mut self, records: &[RingScanRecord]) -> Result<(), RingIoError> {
        let live = self.live.ok_or(IoFailed)?;
        let mut order = self.order.clone();
        if records.len() == order.len() + 1 && records.len() <= LIMIT {
            let slot = (!live & LIVE).trailing_zeros() as u8;
            let seq = order
                .last()
                .map_or(0, |r| r.0)
                .checked_add(1)
                .ok_or(IoFailed)?;
            let last = records.last().unwrap();
            order.push((seq, slot, last.client_scan_id));
            let mut bytes = seq.to_le_bytes().to_vec();
            bytes.extend(sbr1::encode(&[*last]));
            self.slots.stage(slot, &bytes)?;
        } else {
            order.retain(|r| records.iter().any(|rec| rec.client_scan_id == r.2));
        }
        if !order
            .iter()
            .map(|r| r.2)
            .eq(records.iter().map(|r| r.client_scan_id))
        {
            return Err(IoFailed);
        }
        let next = order.iter().fold(VERSION, |bits, r| bits | (1 << r.1));
        if next != live {
            self.live = None;
            self.slots.publish(next)?;
            self.live = Some(next);
            self.order = order;
            // Cleanup is best effort. A power cut here leaves only unreferenced data.
            for slot in 0..LIMIT as u8 {
                if live & !next & (1 << slot) != 0 {
                    self.slots.retire(slot);
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Direction, RingBuffer, RingEnqueueError};
    use std::collections::HashMap;

    #[derive(Default, Clone)]
    struct Fake {
        index: Option<u64>,
        blobs: HashMap<u8, Vec<u8>>,
        fail_stage: bool,
        fail_publish: bool,
    }
    impl Slots for Fake {
        fn index(&mut self) -> Result<Option<u64>, RingIoError> {
            Ok(self.index)
        }
        fn publish(&mut self, value: u64) -> Result<(), RingIoError> {
            if self.fail_publish {
                return Err(IoFailed);
            }
            self.index = Some(value);
            Ok(())
        }
        fn read(&mut self, slot: u8) -> Result<Option<Vec<u8>>, RingIoError> {
            Ok(self.blobs.get(&slot).cloned())
        }
        fn stage(&mut self, slot: u8, b: &[u8]) -> Result<(), RingIoError> {
            if self.fail_stage {
                return Err(IoFailed);
            }
            self.blobs.insert(slot, b.to_vec());
            Ok(())
        }
        fn retire(&mut self, slot: u8) {
            self.blobs.remove(&slot);
        }
    }
    fn boot(slots: Fake) -> RingBuffer<SlotQueue<Fake>> {
        let mut ring = RingBuffer::new(SlotQueue::new(slots));
        assert!(ring.recover_from_storage());
        ring
    }
    fn scan(r: &mut RingBuffer<SlotQueue<Fake>>, t: u64) -> Result<String, RingEnqueueError> {
        r.enqueue("123456789012", Direction::StockOut, t, 3)
    }
    #[test]
    fn full_queue_preserves_fifo_through_holes_reuse_and_reboot() {
        let mut r = boot(Fake::default());
        let mut ids: Vec<_> = (0..60).map(|t| scan(&mut r, t).unwrap()).collect();
        assert_eq!(scan(&mut r, 60), Err(RingEnqueueError::Full));
        assert!(r.acknowledge(&ids.remove(4)));
        ids.push(scan(&mut r, 70).unwrap());
        let mut r = boot(r.into_storage().slots);
        for id in ids {
            assert_eq!(crate::c_str_from_fixed(&r.records()[0].client_scan_id), id);
            assert!(r.acknowledge(&id));
        }
        let s = r.into_storage().slots;
        assert!(s.blobs.is_empty());
        assert_eq!(boot(s).count(), 0);
    }
    #[test]
    fn failed_append_or_ack_preserves_original_retry_id() {
        let mut r = boot(Fake::default());
        let id = scan(&mut r, 5).unwrap();
        let s = r.into_storage().slots;
        for (stage, publish, ack) in [
            (true, false, false),
            (false, true, false),
            (false, true, true),
        ] {
            let mut r = boot(Fake {
                fail_stage: stage,
                fail_publish: publish,
                ..s.clone()
            });
            if ack {
                assert!(!r.acknowledge(&id));
            } else {
                assert_eq!(scan(&mut r, 6), Err(RingEnqueueError::PersistFailed));
            }
            let mut r = boot(Fake {
                fail_stage: false,
                fail_publish: false,
                ..r.into_storage().slots
            });
            assert_eq!(r.count(), 1);
            assert!(r.acknowledge(&id));
        }
    }
    #[test]
    fn missing_index_slot_truncation_or_bad_crc_blocks_overwrite() {
        let mut r = boot(Fake::default());
        scan(&mut r, 1).unwrap();
        let s = r.into_storage().slots;
        for i in 0..4 {
            let mut broken = s.clone();
            match i {
                0 => broken.index = None,
                1 => broken.blobs.clear(),
                2 => broken.blobs.get_mut(&0).unwrap().truncate(50),
                _ => broken.blobs.get_mut(&0).unwrap()[60] ^= 1,
            }
            let mut r = RingBuffer::new(SlotQueue::new(broken.clone()));
            assert!(!r.recover_from_storage());
            assert_eq!(scan(&mut r, 2), Err(RingEnqueueError::PersistFailed));
            let actual = r.into_storage().slots;
            assert_eq!(actual.index, broken.index);
            assert_eq!(actual.blobs, broken.blobs);
        }
    }
}
