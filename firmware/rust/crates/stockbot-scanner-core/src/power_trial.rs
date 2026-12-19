//! Bench trial: does the barcode reader's supply decide whether the device browns out on battery?
//! Battery boots alternate between the reader powered and unpowered, and count how each one ended.

/// Index into the tallies.
const POWERED: usize = 0;
const UNPOWERED: usize = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Trial {
    boots: [u32; 2],
    brownouts: [u32; 2],
    /// The arm of a battery boot that has not been judged yet.
    running: Option<usize>,
}

impl Trial {
    /// Judges the boot before this one, then starts this one. Returns whether to power the reader,
    /// or `None` on external power, where nothing is tried or counted.
    pub fn start_boot(&mut self, ended_in_brownout: bool, on_battery: bool) -> Option<bool> {
        if let Some(arm) = self.running.take() {
            if ended_in_brownout {
                self.brownouts[arm] += 1;
            }
        }
        if !on_battery {
            return None;
        }
        let arm = if self.boots[POWERED] <= self.boots[UNPOWERED] {
            POWERED
        } else {
            UNPOWERED
        };
        self.boots[arm] += 1;
        self.running = Some(arm);
        Some(arm == POWERED)
    }

    pub fn encode(&self) -> String {
        let running = self.running.map_or(2, |arm| arm as u32);
        format!(
            "{},{},{},{},{running}",
            self.boots[0], self.boots[1], self.brownouts[0], self.brownouts[1]
        )
    }

    /// Damaged or missing storage starts a fresh tally.
    pub fn decode(text: &str) -> Self {
        let numbers: Vec<u32> = text.split(',').filter_map(|n| n.parse().ok()).collect();
        let [a, b, c, d, running] = numbers[..] else {
            return Self::default();
        };
        Self {
            boots: [a, b],
            brownouts: [c, d],
            running: (running < 2).then_some(running as usize),
        }
    }

    pub fn to_json(&self) -> String {
        format!(
            "{{\"t\":\"readerTrial\",\"poweredBoots\":{},\"poweredBrownouts\":{},\"unpoweredBoots\":{},\"unpoweredBrownouts\":{}}}",
            self.boots[POWERED],
            self.brownouts[POWERED],
            self.boots[UNPOWERED],
            self.brownouts[UNPOWERED]
        )
    }
}
