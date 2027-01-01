//! A bench load that runs with nobody present: it holds the trigger, injects one scan and lets go,
//! a fixed number of times. It is armed over the console and starts on the next power-on, which is
//! the cold start onto battery.

/// Time for Wi-Fi to join before the first scan.
const START_DELAY_MS: u64 = 30_000;
const SCAN_AFTER_MS: u64 = 1_000;
const RELEASE_AFTER_MS: u64 = 2_000;
const MAX_SCANS: u32 = 1_000;
const INTERVAL_S: std::ops::RangeInclusive<u32> = 3..=3_600;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoadPlan {
    scans: u32,
    interval_s: u32,
    code: String,
}

impl LoadPlan {
    pub fn new(scans: u32, interval_s: u32, code: &str) -> Option<Self> {
        let digits = (8..=14).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_digit());
        let bounded = (1..=MAX_SCANS).contains(&scans) && INTERVAL_S.contains(&interval_s);
        (digits && bounded).then(|| Self {
            scans,
            interval_s,
            code: code.to_owned(),
        })
    }

    pub fn encode(&self) -> String {
        format!("{}|{}|{}", self.scans, self.interval_s, self.code)
    }

    pub fn decode(text: &str) -> Option<Self> {
        let mut fields = text.split('|');
        let scans = fields.next()?.parse().ok()?;
        let interval_s = fields.next()?.parse().ok()?;
        let plan = Self::new(scans, interval_s, fields.next()?)?;
        fields.next().is_none().then_some(plan)
    }

    pub fn scans(&self) -> u32 {
        self.scans
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum LoadStep {
    Press,
    Scan(String),
    Release,
}

#[derive(Debug)]
pub struct LoadRun {
    plan: LoadPlan,
    done: u32,
    phase: u8,
    cycle_ms: u64,
}

impl LoadRun {
    pub fn start(plan: LoadPlan, now_ms: u64) -> Self {
        Self {
            plan,
            done: 0,
            phase: 0,
            cycle_ms: now_ms.saturating_add(START_DELAY_MS),
        }
    }

    /// At most one step per call, so the caller's loop sees the press before the scan.
    pub fn tick(&mut self, now_ms: u64) -> Option<LoadStep> {
        if self.done >= self.plan.scans {
            return None;
        }
        let due = self.cycle_ms
            + match self.phase {
                0 => 0,
                1 => SCAN_AFTER_MS,
                _ => RELEASE_AFTER_MS,
            };
        if now_ms < due {
            return None;
        }
        match self.phase {
            0 => {
                self.phase = 1;
                Some(LoadStep::Press)
            }
            1 => {
                self.phase = 2;
                Some(LoadStep::Scan(self.plan.code.clone()))
            }
            _ => {
                self.phase = 0;
                self.done += 1;
                self.cycle_ms += u64::from(self.plan.interval_s) * 1_000;
                Some(LoadStep::Release)
            }
        }
    }
}
