//! When the offline storage partition may be formatted (`firmware/FINDINGS.md`, F-005).
//!
//! A LittleFS filesystem keeps its superblock, with the text `littlefs`, in its first two blocks.
//! A partition without it there holds no queue of ours, whatever else is on it: a StickS3 that ran
//! other firmware can carry that firmware's files further in. A partition with it is never
//! formatted, even when it will not mount, because it may hold scans that were not sent.

/// LittleFS block size on this flash, and the blocks the superblock lives in.
pub const BLOCK_BYTES: usize = 4096;
pub const SUPERBLOCK_BLOCKS: usize = 2;
const MAGIC: &[u8] = b"littlefs";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartitionContent {
    /// Entirely erased.
    Blank,
    /// Something is there, but no filesystem starts here.
    Foreign,
    /// A filesystem starts here; mount it or leave it alone.
    Filesystem,
}

/// `head` is the first [`SUPERBLOCK_BLOCKS`] blocks; `rest_blank` says whether everything after
/// them is erased.
pub fn classify_partition(head: &[u8], rest_blank: bool) -> PartitionContent {
    if head.windows(MAGIC.len()).any(|w| w == MAGIC) {
        PartitionContent::Filesystem
    } else if rest_blank && head.iter().all(|&b| b == 0xff) {
        PartitionContent::Blank
    } else {
        PartitionContent::Foreign
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn erased() -> Vec<u8> {
        vec![0xff; BLOCK_BYTES * SUPERBLOCK_BLOCKS]
    }

    #[test]
    fn erased_partition_is_blank() {
        assert_eq!(classify_partition(&erased(), true), PartitionContent::Blank);
    }

    #[test]
    fn data_with_no_superblock_at_the_start_is_foreign() {
        // The bench device: first two blocks erased, another firmware's files further in.
        assert_eq!(
            classify_partition(&erased(), false),
            PartitionContent::Foreign
        );
        let mut junk = erased();
        junk[100] = 0;
        assert_eq!(classify_partition(&junk, true), PartitionContent::Foreign);
    }

    #[test]
    fn a_superblock_in_either_copy_protects_the_partition() {
        for block in 0..SUPERBLOCK_BLOCKS {
            let mut head = erased();
            let at = block * BLOCK_BYTES + 8;
            head[at..at + MAGIC.len()].copy_from_slice(MAGIC);
            assert_eq!(
                classify_partition(&head, false),
                PartitionContent::Filesystem
            );
        }
    }
}
