//! Storage policy for the offline scan partition.
//! Missing LittleFS metadata can mean either foreign data or damaged scans.
//! Only a verified fully erased partition may be initialized automatically.

/// LittleFS block size on this flash, and the blocks the superblock lives in.
pub const BLOCK_BYTES: usize = 4096;
pub const SUPERBLOCK_BLOCKS: usize = 2;
const MAGIC: &[u8] = b"littlefs";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartitionContent {
    /// Entirely erased.
    Blank,
    /// Nonempty with no recognized superblock. Preserve for recovery.
    Foreign,
    /// A filesystem starts here; mount it or leave it alone.
    Filesystem,
}

impl PartitionContent {
    pub fn may_initialize(self) -> bool {
        self == Self::Blank
    }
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
    fn only_completely_erased_storage_can_be_initialized() {
        let mut damaged = erased();
        damaged[0] = 0;
        assert!(!classify_partition(&damaged, true).may_initialize());
        assert!(!classify_partition(&erased(), false).may_initialize());
        assert!(!PartitionContent::Filesystem.may_initialize());
        assert!(classify_partition(&erased(), true).may_initialize());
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
