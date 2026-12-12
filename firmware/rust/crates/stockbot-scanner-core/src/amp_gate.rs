//! When the speaker amplifier should have power: only while a cue can be heard.
//!
//! The amplifier enable lives on the power chip, which an ESP32 reset does not touch. Leaving it
//! on while idle means any reset leaves it on with the audio pins floating
//! (`firmware/FINDINGS.md`, H-2).

/// Kept on after the last sample so the end of a cue is not clipped.
pub const AMP_TAIL_MS: u64 = 80;

#[derive(Clone, Copy, Debug, Default)]
pub struct AmpGate {
    audio_ends_ms: Option<u64>,
}

impl AmpGate {
    pub fn is_on(&self) -> bool {
        self.audio_ends_ms.is_some()
    }

    /// A cue of `cue_ms` was queued behind whatever is still playing. Returns true when the
    /// amplifier has to be switched on for it.
    pub fn cue_queued(&mut self, now_ms: u64, cue_ms: u64) -> bool {
        let was_off = !self.is_on();
        let starts = self.audio_ends_ms.map_or(now_ms, |ends| ends.max(now_ms));
        self.audio_ends_ms = Some(starts.saturating_add(cue_ms));
        was_off
    }

    /// Returns true once, when the audio has finished and the amplifier has to be switched off.
    pub fn power_off_due(&mut self, now_ms: u64) -> bool {
        let due = self
            .audio_ends_ms
            .is_some_and(|ends| now_ms >= ends.saturating_add(AMP_TAIL_MS));
        if due {
            self.audio_ends_ms = None;
        }
        due
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_gate_is_off_and_never_asks_to_switch() {
        let mut gate = AmpGate::default();
        assert!(!gate.is_on());
        assert!(!gate.power_off_due(1_000_000));
    }

    #[test]
    fn switches_off_once_after_the_cue_and_tail() {
        let mut gate = AmpGate::default();
        assert!(gate.cue_queued(100, 200));
        assert!(!gate.power_off_due(300 + AMP_TAIL_MS - 1));
        assert!(gate.power_off_due(300 + AMP_TAIL_MS));
        assert!(!gate.power_off_due(10_000));
        assert!(!gate.is_on());
    }

    #[test]
    fn a_second_cue_extends_from_the_end_of_the_first() {
        let mut gate = AmpGate::default();
        assert!(gate.cue_queued(0, 200));
        assert!(!gate.cue_queued(50, 200));
        assert!(!gate.power_off_due(399 + AMP_TAIL_MS));
        assert!(gate.power_off_due(400 + AMP_TAIL_MS));
    }
}
