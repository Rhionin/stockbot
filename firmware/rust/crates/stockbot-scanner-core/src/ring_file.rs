//! Atomic SBR1 snapshots on an already mounted filesystem.
use crate::{sbr1, RingIoError, RingScanRecord, RingStorage, RING_CAPACITY};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

const MAX_BYTES: usize = 8 + RING_CAPACITY * 64;

/// Filesystem boundary used to exercise power-loss and I/O failures on the host.
pub trait SnapshotFiles {
    type Writer: Write;
    fn read(&mut self) -> io::Result<Vec<u8>>;
    fn create_temp(&mut self) -> io::Result<Self::Writer>;
    fn sync_and_close(&mut self, writer: Self::Writer, expected_size: usize) -> io::Result<()>;
    fn replace(&mut self) -> io::Result<()>;
}

pub struct FileRingStorage<F: SnapshotFiles> {
    files: F,
}

impl<F: SnapshotFiles> FileRingStorage<F> {
    pub fn new(files: F) -> Self {
        Self { files }
    }
}

impl<F: SnapshotFiles> RingStorage for FileRingStorage<F> {
    fn read_all(&mut self) -> Result<Vec<RingScanRecord>, RingIoError> {
        let bytes = match self.files.read() {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err(RingIoError::IoFailed),
        };
        match sbr1::decode(&bytes) {
            Ok(records) if bytes.len() == 8 + records.len() * 64 => Ok(records),
            _ => {
                eprintln!("Offline queue snapshot is corrupt; starting with an empty queue");
                Ok(Vec::new())
            }
        }
    }

    fn write_all(&mut self, records: &[RingScanRecord]) -> Result<(), RingIoError> {
        if records.len() > RING_CAPACITY {
            return Err(RingIoError::IoFailed);
        }
        let bytes = sbr1::encode(records);
        let result = (|| {
            let mut writer = self.files.create_temp()?;
            writer.write_all(&bytes)?;
            writer.flush()?;
            self.files.sync_and_close(writer, bytes.len())?;
            self.files.replace()
        })();
        result.map_err(|_: io::Error| RingIoError::IoFailed)
    }
}

/// The two paths must be in the same LittleFS mount for atomic rename.
pub struct DirectorySnapshots {
    committed: PathBuf,
    temporary: PathBuf,
}

impl DirectorySnapshots {
    pub fn new(directory: &Path) -> Self {
        Self {
            committed: directory.join("scan_ring.bin"),
            temporary: directory.join("scan_ring.tmp"),
        }
    }
}

impl SnapshotFiles for DirectorySnapshots {
    type Writer = File;

    fn read(&mut self) -> io::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        File::open(&self.committed)?
            .take((MAX_BYTES + 1) as u64)
            .read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    fn create_temp(&mut self) -> io::Result<File> {
        OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&self.temporary)
    }

    fn sync_and_close(&mut self, writer: File, expected_size: usize) -> io::Result<()> {
        if writer.metadata()?.len() != expected_size as u64 {
            return Err(io::Error::other("Incomplete offline queue snapshot"));
        }
        writer.sync_all()?;
        drop(writer);
        Ok(())
    }

    fn replace(&mut self) -> io::Result<()> {
        fs::rename(&self.temporary, &self.committed)
    }
}
