//! Exclusive LittleFS ownership for the offline scan queue.
#![deny(unsafe_op_in_unsafe_fn)]
#![deny(clippy::undocumented_unsafe_blocks)]

use esp_idf_svc::partition::EspPartition;
use esp_idf_svc::sys;
use esp_idf_svc::sys::{EspError, ESP_ERR_INVALID_STATE, ESP_ERR_NOT_FOUND};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use stockbot_scanner_core::ring_file::{DirectorySnapshots, FileRingStorage};
use stockbot_scanner_core::storage_policy::{
    classify_partition, PartitionContent, BLOCK_BYTES, SUPERBLOCK_BLOCKS,
};
use stockbot_scanner_core::telemetry::StorageState;
use stockbot_scanner_core::{RingIoError, RingScanRecord, RingStorage};

pub mod crumb;

static TAKEN: AtomicBool = AtomicBool::new(false);
const MOUNT: &str = "/stockbot-queue";

pub struct PersistentRing {
    files: Option<FileRingStorage<DirectorySnapshots>>,
    state: StorageState,
}

/// Trusts exactly the certificate authorities in `pem` (NUL-terminated) for TLS. Bench builds only.
pub fn set_global_ca_store(pem: &'static [u8]) -> Result<(), sys::EspError> {
    // SAFETY: the pointer and length describe one live buffer, and the store takes its own copy.
    // ESP-IDF rejects a buffer that is not NUL-terminated PEM.
    sys::esp!(unsafe { sys::esp_tls_set_global_ca_store(pem.as_ptr(), pem.len() as _) })
}

/// Lowest free heap since boot, in bytes.
pub fn min_free_heap() -> u32 {
    // SAFETY: reads an allocator statistic; no arguments and no preconditions.
    unsafe { sys::esp_get_minimum_free_heap_size() }
}

impl PersistentRing {
    pub fn open() -> Result<Self, EspError> {
        if TAKEN.swap(true, Ordering::SeqCst) {
            return Err(EspError::from_infallible::<ESP_ERR_INVALID_STATE>());
        }
        let content = partition_content()?;
        if content == PartitionContent::Foreign {
            return Err(EspError::from_infallible::<ESP_ERR_INVALID_STATE>());
        }
        if content.may_initialize() {
            // SAFETY: TAKEN owns this partition exclusively, no filesystem starts on it, and
            // the static NUL-terminated label remains valid for the call.
            sys::esp!(unsafe { sys::esp_littlefs_format(b"littlefs\0".as_ptr().cast()) })?;
        }
        let config = sys::esp_vfs_littlefs_conf_t {
            base_path: b"/stockbot-queue\0".as_ptr().cast(),
            partition_label: b"littlefs\0".as_ptr().cast(),
            ..Default::default()
        };
        // SAFETY: this is the sole mount owner; label and path are static C strings.
        // The zeroed flags disable automatic formatting. Mount lasts until reboot.
        sys::esp!(unsafe { sys::esp_vfs_littlefs_register(&config) })?;
        Ok(Self {
            files: Some(FileRingStorage::new(DirectorySnapshots::new(Path::new(
                MOUNT,
            )))),
            state: match content {
                PartitionContent::Blank => StorageState::FormattedBlank,
                PartitionContent::Foreign => StorageState::Refused,
                PartitionContent::Filesystem => StorageState::Mounted,
            },
        })
    }

    /// Continue setup and diagnostics while refusing scans when storage cannot mount.
    pub fn unavailable() -> Self {
        Self {
            files: None,
            state: StorageState::Refused,
        }
    }

    /// What opening did this boot.
    pub fn state(&self) -> StorageState {
        self.state
    }
}

fn partition_content() -> Result<PartitionContent, EspError> {
    // SAFETY: called only once after acquiring TAKEN, before any filesystem is created.
    // This temporary handle is dropped before the partition is handed to LittleFS.
    let mut partition = unsafe { EspPartition::new("littlefs") }?
        .ok_or_else(EspError::from_infallible::<ESP_ERR_NOT_FOUND>)?;
    if partition.address() != 0x620000 || partition.size() != 0x100000 {
        return Err(EspError::from_infallible::<ESP_ERR_INVALID_STATE>());
    }
    let mut head = vec![0; BLOCK_BYTES * SUPERBLOCK_BLOCKS];
    partition.read(0, &mut head)?;
    let mut rest_blank = true;
    let mut bytes = [0; 512];
    for offset in (head.len()..partition.size()).step_by(bytes.len()) {
        partition.read(offset, &mut bytes)?;
        if bytes.iter().any(|byte| *byte != 0xff) {
            rest_blank = false;
            break;
        }
    }
    Ok(classify_partition(&head, rest_blank))
}

impl RingStorage for PersistentRing {
    fn read_all(&mut self) -> Result<Vec<RingScanRecord>, RingIoError> {
        self.files.as_mut().ok_or(RingIoError::IoFailed)?.read_all()
    }

    fn write_all(&mut self, records: &[RingScanRecord]) -> Result<(), RingIoError> {
        self.files
            .as_mut()
            .ok_or(RingIoError::IoFailed)?
            .write_all(records)
    }
}
