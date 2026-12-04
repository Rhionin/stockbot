mod common;

use common::memory_ring_storage::MemoryRingStorage;
use stockbot_scanner_core::{
    c_str_from_fixed, Direction, RingBuffer, RingEnqueueError, RingIoError, RingScanRecord,
    RingStorage, RING_CAPACITY,
};

#[derive(Default)]
struct FailingStorage {
    records: Vec<RingScanRecord>,
    fail_next_write: bool,
}

impl RingStorage for FailingStorage {
    fn read_all(&mut self) -> Result<Vec<RingScanRecord>, RingIoError> {
        Ok(self.records.clone())
    }

    fn write_all(&mut self, records: &[RingScanRecord]) -> Result<(), RingIoError> {
        if self.fail_next_write {
            self.fail_next_write = false;
            return Err(RingIoError::IoFailed);
        }
        self.records = records.to_vec();
        Ok(())
    }
}

fn try_enqueue(
    ring: &mut RingBuffer<MemoryRingStorage>,
    barcode: &str,
    direction: Direction,
    now_ms: u64,
    boot: u32,
) -> bool {
    ring.enqueue(barcode, direction, now_ms, boot).is_ok()
}

/// Offline ring buffer: enqueue, capacity, persistence and clearing.
#[test]
fn ring_buffer() {
    let storage = MemoryRingStorage::default();
    let mut ring = RingBuffer::new(storage);
    assert!(ring.recover_from_storage());

    for i in 0..RING_CAPACITY {
        assert!(try_enqueue(
            &mut ring,
            "4011",
            Direction::StockOut,
            i as u64,
            1
        ));
    }
    assert!(ring.is_full());
    assert!(!try_enqueue(
        &mut ring,
        "9999",
        Direction::StockOut,
        9999,
        1
    ));
    let batch = ring.peek_batch(20);
    assert_eq!(batch.len(), 20);
    assert_eq!(c_str_from_fixed(&batch[0].barcode), "4011");
    assert!(ring.acknowledge(&c_str_from_fixed(&batch[0].client_scan_id)));
    assert_eq!(ring.count(), RING_CAPACITY - 1);

    let storage2 = MemoryRingStorage::default();
    let storage2 = {
        let mut r1 = RingBuffer::new(storage2);
        let _ = r1.enqueue("123", Direction::StockIn, 1, 1);
        r1.into_storage()
    };
    let mut r2 = RingBuffer::new(storage2);
    assert!(r2.recover_from_storage());
    assert_eq!(r2.count(), 1);

    let storage3 = MemoryRingStorage::default();
    let storage3 = {
        let mut writer = RingBuffer::new(storage3);
        let _ = writer.enqueue("4011", Direction::StockOut, 500, 7);
        writer.into_storage()
    };
    let mut persisted = storage3.records.clone();
    assert!(!persisted.is_empty());
    persisted[0].crc32 ^= 0x00ff_ffff;
    let storage3 = MemoryRingStorage { records: persisted };
    let mut corrupt = RingBuffer::new(storage3);
    assert!(corrupt.recover_from_storage());
    assert_eq!(corrupt.count(), 0);
}

#[test]
fn failed_persistence_keeps_memory_and_storage_consistent() {
    let mut ring = RingBuffer::new(FailingStorage::default());
    assert!(ring.recover_from_storage());
    let first = ring.enqueue("4011", Direction::StockOut, 1, 1).unwrap();

    let mut storage = ring.into_storage();
    storage.fail_next_write = true;
    let mut ring = RingBuffer::new(storage);
    assert!(ring.recover_from_storage());
    assert_eq!(
        ring.enqueue("4012", Direction::StockOut, 2, 1),
        Err(RingEnqueueError::PersistFailed)
    );
    assert_eq!(ring.count(), 1);

    let mut storage = ring.into_storage();
    storage.fail_next_write = true;
    let mut ring = RingBuffer::new(storage);
    assert!(ring.recover_from_storage());
    assert!(!ring.acknowledge(&first));
    assert_eq!(ring.count(), 1);
    assert_eq!(
        c_str_from_fixed(&ring.peek_batch(1)[0].client_scan_id),
        first
    );
    let storage = ring.into_storage();
    let mut recovered = RingBuffer::new(storage);
    assert!(recovered.recover_from_storage());
    assert_eq!(recovered.count(), 1);
}
