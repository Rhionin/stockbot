//! When the barcode reader's 5 V output should be on. On battery the reader's draw is more than the
//! cell can carry beside Wi-Fi (F-026), so the output follows what the controller wants: on while
//! decoding is wanted, off shortly after. The caller does the I2C writes and reports back, so a
//! failed write is tried again.

/// How long the output stays on after decoding stops being wanted, so a read made just before the
/// button was released is still collected.
pub const LINGER_MS: u64 = 1_000;
/// After power-on the reader needs this long before a failure to answer counts as a fault.
pub const WARMUP_MS: u64 = 3_000;

/// The same grace for a reader whose supply cannot be switched: it powers up with the board.
pub fn starting_with_board(now_ms: u64) -> bool {
    now_ms < WARMUP_MS
}

/// Give the radio time to complete its initial association before starting the reader.
/// A finite limit keeps scanning available when the saved network is unavailable.
pub const INITIAL_JOIN_WAIT_MS: u64 = 15_000;

pub fn reader_start_radio_busy(now_ms: u64, joining: bool, request: bool) -> bool {
    request || (joining && now_ms < INITIAL_JOIN_WAIT_MS)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ReaderSupply {
    /// What the output was last set to; unknown until the first write succeeds.
    level: Option<bool>,
    on_at_ms: u64,
    idle_since_ms: Option<u64>,
}

impl ReaderSupply {
    /// Returns the level to write now, if the output must change. The first call always returns a
    /// level, because the output's state at boot is not known to this code. Switching on waits
    /// while a request is in flight: the surge when the reader starts browns the stick out if it
    /// lands on a transmit burst (exp. 017).
    pub fn pending(&mut self, now_ms: u64, wanted: bool, radio_busy: bool) -> Option<bool> {
        if self.level.is_none() {
            return Some(false);
        }
        if wanted {
            self.idle_since_ms = None;
            return (self.level != Some(true) && !radio_busy).then_some(true);
        }
        match self.level {
            None => Some(false),
            Some(false) => None,
            Some(true) => {
                let since = *self.idle_since_ms.get_or_insert(now_ms);
                (now_ms.saturating_sub(since) >= LINGER_MS).then_some(false)
            }
        }
    }

    /// Call after the write of `level` succeeded.
    pub fn applied(&mut self, now_ms: u64, level: bool) {
        self.level = Some(level);
        self.idle_since_ms = None;
        if level {
            self.on_at_ms = now_ms;
        }
    }

    pub fn is_on(&self) -> bool {
        self.level == Some(true)
    }

    /// The output is on and the reader may not be up yet.
    pub fn warming_up(&self, now_ms: u64) -> bool {
        self.is_on() && now_ms.saturating_sub(self.on_at_ms) < WARMUP_MS
    }
}
