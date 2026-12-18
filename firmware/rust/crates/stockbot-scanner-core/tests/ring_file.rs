use std::cell::RefCell;
use std::io::{self, Write};
use std::rc::Rc;
use stockbot_scanner_core::ring_file::{DirectorySnapshots, FileRingStorage, SnapshotFiles};
use stockbot_scanner_core::{c_str_from_fixed, Direction, RingBuffer};

#[derive(Clone, Copy, PartialEq, Eq, Default)]
enum Failure {
    #[default]
    None,
    Create,
    PartialWrite,
    Flush,
    Sync,
    Rename,
}

#[derive(Default)]
struct Disk {
    committed: Vec<u8>,
    temporary: Vec<u8>,
    failure: Failure,
}

#[derive(Clone, Default)]
struct Files(Rc<RefCell<Disk>>);

fn failed() -> io::Error {
    io::Error::other("injected filesystem failure")
}

struct Writer(Files);

impl Write for Writer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let mut disk = self.0 .0.borrow_mut();
        if disk.failure == Failure::PartialWrite && !disk.temporary.is_empty() {
            return Err(failed());
        }
        let len = if disk.failure == Failure::PartialWrite {
            bytes.len().min(5)
        } else {
            bytes.len()
        };
        disk.temporary.extend_from_slice(&bytes[..len]);
        Ok(len)
    }

    fn flush(&mut self) -> io::Result<()> {
        if self.0 .0.borrow().failure == Failure::Flush {
            Err(failed())
        } else {
            Ok(())
        }
    }
}

impl SnapshotFiles for Files {
    type Writer = Writer;

    fn read(&mut self) -> io::Result<Vec<u8>> {
        Ok(self.0.borrow().committed.clone())
    }

    fn create_temp(&mut self) -> io::Result<Writer> {
        if self.0.borrow().failure == Failure::Create {
            return Err(failed());
        }
        self.0.borrow_mut().temporary.clear();
        Ok(Writer(self.clone()))
    }

    fn sync_and_close(&mut self, _: Writer, expected: usize) -> io::Result<()> {
        let disk = self.0.borrow();
        if disk.failure == Failure::Sync || disk.temporary.len() != expected {
            return Err(failed());
        }
        Ok(())
    }

    fn replace(&mut self) -> io::Result<()> {
        let mut disk = self.0.borrow_mut();
        if disk.failure == Failure::Rename {
            return Err(failed());
        }
        disk.committed = disk.temporary.clone();
        Ok(())
    }
}

#[test]
fn failed_snapshot_preserves_committed_queue_after_reboot() {
    for failure in [
        Failure::Create,
        Failure::PartialWrite,
        Failure::Flush,
        Failure::Sync,
        Failure::Rename,
    ] {
        let files = Files::default();
        let mut ring = RingBuffer::new(FileRingStorage::new(files.clone()));
        let id = ring.enqueue("4011", Direction::StockOut, 10, 1).unwrap();
        let committed = files.0.borrow().committed.clone();
        files.0.borrow_mut().failure = failure;
        assert!(ring.enqueue("4012", Direction::StockIn, 20, 1).is_err());
        assert_eq!(files.0.borrow().committed, committed);
        assert_eq!(ring.count(), 1);
        drop(ring);
        let mut rebooted = RingBuffer::new(FileRingStorage::new(files));
        assert!(rebooted.recover_from_storage());
        assert_eq!(rebooted.count(), 1);
        assert_eq!(c_str_from_fixed(&rebooted.records()[0].client_scan_id), id);
    }
}

#[test]
fn five_scans_keep_order_and_ids_through_reboot_and_drain() {
    let files = Files::default();
    let mut ring = RingBuffer::new(FileRingStorage::new(files.clone()));
    let mut ids = Vec::new();
    for i in 1..=5 {
        ids.push(
            ring.enqueue(&format!("401{i}"), Direction::StockOut, i, 1)
                .unwrap(),
        );
    }
    drop(ring);
    for id in &ids {
        let mut ring = RingBuffer::new(FileRingStorage::new(files.clone()));
        assert!(ring.recover_from_storage());
        assert_eq!(c_str_from_fixed(&ring.records()[0].client_scan_id), *id);
        assert!(ring.acknowledge(id));
    }
    let mut ring = RingBuffer::new(FileRingStorage::new(files));
    assert!(ring.recover_from_storage());
    assert_eq!(ring.count(), 0);
}

#[test]
fn real_files_ignore_orphan_temp_and_preserve_queue_when_temp_cannot_open() {
    let directory = std::env::temp_dir().join(format!(
        "stockbot-ring-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir(&directory).unwrap();
    let mut ring = RingBuffer::new(FileRingStorage::new(DirectorySnapshots::new(&directory)));
    assert!(ring.recover_from_storage());
    let id = ring.enqueue("4011", Direction::StockOut, 10, 1).unwrap();
    drop(ring);
    // An interrupted write can leave a partial temporary file; it must never be replayed.
    std::fs::write(directory.join("scan_ring.tmp"), b"partial snapshot").unwrap();
    let mut ring = RingBuffer::new(FileRingStorage::new(DirectorySnapshots::new(&directory)));
    assert!(ring.recover_from_storage());
    assert_eq!(c_str_from_fixed(&ring.records()[0].client_scan_id), id);
    std::fs::remove_file(directory.join("scan_ring.tmp")).unwrap();
    std::fs::create_dir(directory.join("scan_ring.tmp")).unwrap();
    assert!(ring.enqueue("4012", Direction::StockOut, 20, 2).is_err());
    drop(ring);
    let mut ring = RingBuffer::new(FileRingStorage::new(DirectorySnapshots::new(&directory)));
    assert!(ring.recover_from_storage());
    assert_eq!(ring.count(), 1);
    assert_eq!(c_str_from_fixed(&ring.records()[0].client_scan_id), id);
    drop(ring);
    std::fs::write(directory.join("scan_ring.bin"), b"unknown format").unwrap();
    let mut ring = RingBuffer::new(FileRingStorage::new(DirectorySnapshots::new(&directory)));
    assert!(ring.recover_from_storage());
    assert_eq!(ring.count(), 0);
    std::fs::remove_dir_all(directory).unwrap();
}

/// Reports its size as ESP-IDF's LittleFS does: only what has been synced.
struct SyncedSizeOnly {
    written: u64,
    synced: u64,
}

impl stockbot_scanner_core::ring_file::SyncedFile for SyncedSizeOnly {
    fn sync(&mut self) -> io::Result<()> {
        self.synced = self.written;
        Ok(())
    }

    fn stored_len(&mut self) -> io::Result<u64> {
        Ok(self.synced)
    }
}

#[test]
fn a_file_is_synced_before_its_size_is_checked() {
    use stockbot_scanner_core::ring_file::sync_and_verify;
    let mut file = SyncedSizeOnly {
        written: 72,
        synced: 0,
    };
    sync_and_verify(&mut file, 72).unwrap();

    file.written = 40;
    assert!(sync_and_verify(&mut file, 72).is_err(), "short write");
}
