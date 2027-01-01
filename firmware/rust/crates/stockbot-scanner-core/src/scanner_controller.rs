//! Scanner orchestration: scans, pairing, offline ring buffer, flush and heartbeat policy.

use crate::barcode::{
    accept_with_duplicate_cooldown, classify_barcode, is_pairing_code, BarcodeKind, Direction,
    DuplicateCooldownState, OperationalState,
};
use crate::button_hold_tracker::{ButtonHoldTracker, ModeButtonHoldPhase, ModeButtonReleaseAction};
use crate::diagnostics::{
    DiagnosticCode, DiagnosticEvent, DiagnosticJournal, FaultSignals, JOURNAL_KEY,
};
use crate::display_model::{
    apply_display_band_colors, build_display_model, AudioCue, DisplayBands, DisplayModelInput,
    ScanResultView, ScanStatusKind, UiScreen,
};
use crate::motion::MotionGuard;
use crate::nvs_config::NvsConfig;
use crate::protocol_json::{
    http_failure_is_retryable, pairing_complete_failure_is_client_rejected,
    pairing_complete_failure_is_expired, pairing_complete_failure_is_rate_limited,
    parse_device_scan_batch_response_json, parse_setup_qr_payload, DeviceHubConfigParsed,
    PairCompleteParsed,
};
use crate::retry_policy::{
    may_send, on_outcome, parse_retry_after_ms, Op, Outcome, RetryState, SplitMix64,
};
use crate::ring_buffer::{c_str_from_fixed, ring_scan_age_ms, RingBuffer, RingStorage};
use crate::scanner_ports::{
    CaptivePortalHal, CaptivePortalSubmission, DeviceClient, DisplayHal, FeedbackHal, NvsStore,
    PowerHal, ScannerHal, WifiStationHal,
};
use crate::scanner_state::{ButtonHoldGesture, CommitMode, ModeChime, ScannerState};
use crate::setup_network::ap_suffix_from_mac_address;
use crate::telemetry::{
    mask_long_digit_runs, BootLog, BootRecord, BuildInfo, Counters, StorageState, BOOT_LOG_KEY,
};
use crate::text::{normalize_scan, trim_ascii};

const HUB_VERSION: &str = "1.0.0-esp32";
const HEARTBEAT_INTERVAL_MS: u64 = 60_000;
const TRANSIENT_SCAN_MS: u64 = 4_000;
/// How long a scan's result stays up before the ready screen returns.
const SCAN_RESULT_MS: u64 = 10_000;
const DOCK_BANNER_MS: u64 = 2_000;
const BUFFER_FULL_FEEDBACK_MIN_INTERVAL_MS: u64 = 1_500;
const BUFFER_REFUSAL_TRANSIENT_MS: u64 = 4_000;
const BENCH_REREAD_REST_MS: u64 = 500;
const REJECTED_CODE_QUIET_MS: u64 = 1_500;
/// Sent for a code the filter rejects while the bench load runs, so any barcode in view will do.
const BENCH_LOAD_BARCODE: &str = "041220576463";

fn battery_bars(percent: i32) -> String {
    let count = ((percent.clamp(0, 100) + 24) / 25) as usize;
    format!("B[{}{}]", "|".repeat(count), ".".repeat(4 - count))
}

#[cfg(test)]
#[test]
fn battery_bars_cover_empty_full_and_boundaries() {
    assert_eq!(battery_bars(-1), "B[....]");
    assert_eq!(battery_bars(1), "B[|...]");
    assert_eq!(battery_bars(25), "B[|...]");
    assert_eq!(battery_bars(26), "B[||..]");
    assert_eq!(battery_bars(100), "B[||||]");
    assert_eq!(battery_bars(101), "B[||||]");
}

fn parse_scan_status_kind(scan_status: &str) -> ScanStatusKind {
    match scan_status {
        "queued" => ScanStatusKind::Queued,
        "committed" => ScanStatusKind::Committed,
        "flagged" => ScanStatusKind::Flagged,
        _ => ScanStatusKind::None,
    }
}

fn scan_delivery_status_should_ack(status: &str) -> bool {
    matches!(
        status,
        "created" | "accepted" | "duplicate" | "rejected" | "conflict"
    )
}

pub struct ScannerController<'a, RS: RingStorage> {
    scanner: &'a mut dyn ScannerHal,
    display: &'a mut dyn DisplayHal,
    feedback: &'a mut dyn FeedbackHal,
    power: &'a mut dyn PowerHal,
    nvs: &'a mut dyn NvsStore,
    portal: &'a mut dyn CaptivePortalHal,
    client: &'a mut dyn DeviceClient,
    wifi: &'a mut dyn WifiStationHal,
    ring: &'a mut RingBuffer<RS>,

    state: ScannerState,
    config: NvsConfig,
    cooldown: DuplicateCooldownState,
    ui_screen: UiScreen,
    last_scan: ScanResultView,
    boot_ms: u64,
    transient_until_ms: u64,
    /// Deadline and length of a result hold started since the last `settle_screen_timer`.
    unsettled_hold: Option<(u64, u64)>,
    /// A scan was shown as saved for later and has not yet been reported as sent.
    offline_notice_pending: bool,
    last_heartbeat_ms: u64,
    storage_retry_after_ms: u64,
    storage_recovery_failed: bool,
    last_vbus: bool,
    /// Last continuous-mode value sent to the reader (it boots in manual trigger mode).
    continuous_applied: bool,
    wifi_online: bool,
    radio_disabled: bool,
    uploading: Option<String>,
    latest_capture: Option<String>,
    upload_progress_delay_ms: u64,
    upload_progress_at: Option<u64>,
    device_revoked: bool,
    last_buffer_full_buzz_ms: Option<u64>,
    one_d_locked: bool,
    portal_active: bool,
    wifi_update_mode: bool,
    wifi_button_hold_active: bool,
    wifi_button_hold_erase: bool,
    mode_button_tracker: ButtonHoldTracker,
    mode_button_shown_phase: Option<ModeButtonHoldPhase>,
    manual_retrigger_pending: bool,
    trigger_continuous: bool,
    trigger_only: bool,
    bench_reread_ms: u64,
    bench_muted: bool,
    last_rejected_code_ms: Option<u64>,
    motion: MotionGuard,
    /// The jostle guard is on; refreshed from `motion` on every sample and tick.
    moving: bool,
    ap_suffix: String,
    connected_household_name: String,
    boot_id: String,
    retry_state: RetryState,
    retry_rng: SplitMix64,
    /// Host scenario/tests pin jitter draws (`1000` => wait equals envelope).
    host_test_permille_override: Option<u32>,
    hub_version: String,
    diagnostics: DiagnosticJournal,
    fault_signals: FaultSignals,
    reset_reason: DiagnosticCode,
    boot_log: BootLog,
    build_info: BuildInfo,
    storage_state: StorageState,
    min_free_heap: u32,
    battery_mv: u16,
    min_battery_mv: u16,
    /// Receives each telemetry line as JSON; the firmware prints it as `TLM {json}`.
    trace: Option<&'a mut dyn FnMut(&str)>,
    traced_screen: String,
    traced_waiting: Option<usize>,
    station_was_up: bool,
    station_seen_up: bool,
    /// Set when the server refuses a heartbeat that carries diagnostics, so an older server
    /// still gets heartbeats.
    diagnostics_refused: bool,
    last_tick_ms: u64,
}

impl<'a, RS: RingStorage> ScannerController<'a, RS> {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        scanner: &'a mut dyn ScannerHal,
        display: &'a mut dyn DisplayHal,
        feedback: &'a mut dyn FeedbackHal,
        power: &'a mut dyn PowerHal,
        nvs: &'a mut dyn NvsStore,
        portal: &'a mut dyn CaptivePortalHal,
        client: &'a mut dyn DeviceClient,
        wifi: &'a mut dyn WifiStationHal,
        ring: &'a mut RingBuffer<RS>,
    ) -> Self {
        Self {
            scanner,
            display,
            feedback,
            power,
            nvs,
            portal,
            client,
            wifi,
            ring,
            state: ScannerState::default(),
            config: NvsConfig::default(),
            cooldown: DuplicateCooldownState::default(),
            ui_screen: UiScreen::S0Unprovisioned,
            last_scan: ScanResultView::default(),
            boot_ms: 0,
            transient_until_ms: 0,
            unsettled_hold: None,
            offline_notice_pending: false,
            last_heartbeat_ms: 0,
            storage_retry_after_ms: 0,
            storage_recovery_failed: false,
            last_vbus: false,
            continuous_applied: false,
            wifi_online: false,
            radio_disabled: false,
            uploading: None,
            latest_capture: None,
            upload_progress_delay_ms: 0,
            upload_progress_at: None,
            device_revoked: false,
            last_buffer_full_buzz_ms: None,
            one_d_locked: false,
            portal_active: false,
            wifi_update_mode: false,
            wifi_button_hold_active: false,
            wifi_button_hold_erase: false,
            mode_button_tracker: ButtonHoldTracker::new(),
            mode_button_shown_phase: None,
            manual_retrigger_pending: false,
            trigger_continuous: false,
            trigger_only: false,
            bench_reread_ms: 0,
            bench_muted: false,
            last_rejected_code_ms: None,
            motion: MotionGuard::default(),
            moving: false,
            ap_suffix: String::new(),
            connected_household_name: String::new(),
            boot_id: String::new(),
            retry_state: RetryState::default(),
            retry_rng: SplitMix64::new(0),
            host_test_permille_override: None,
            hub_version: HUB_VERSION.to_owned(),
            diagnostics: DiagnosticJournal::default(),
            fault_signals: FaultSignals::default(),
            reset_reason: DiagnosticCode::ResetUnknown,
            boot_log: BootLog::default(),
            build_info: BuildInfo::default(),
            storage_state: StorageState::Unknown,
            min_free_heap: 0,
            battery_mv: 0,
            min_battery_mv: 0,
            trace: None,
            traced_screen: String::new(),
            traced_waiting: None,
            station_was_up: false,
            station_seen_up: false,
            diagnostics_refused: false,
            last_tick_ms: 0,
        }
    }

    pub fn set_build_info(&mut self, build: BuildInfo) {
        self.build_info = build;
    }

    /// How storage opened this boot; call before [`ScannerController::begin`].
    pub fn set_storage_state(&mut self, state: StorageState) {
        self.storage_state = state;
    }

    pub fn set_trace(&mut self, trace: &'a mut dyn FnMut(&str)) {
        self.trace = Some(trace);
    }

    pub fn boot_records(&self) -> &[BootRecord] {
        self.boot_log.records()
    }

    pub fn pending_diagnostics(&self) -> Vec<DiagnosticEvent> {
        self.diagnostics.pending()
    }

    fn uptime_s(&self, now_ms: u64) -> u32 {
        (now_ms.saturating_sub(self.boot_ms) / 1000) as u32
    }

    fn emit(&mut self, line: &str) {
        if let Some(trace) = self.trace.as_mut() {
            trace(line);
        }
    }

    /// Journals an allowlisted event for the server and traces it, once per boot per code.
    fn record_event(&mut self, code: DiagnosticCode, now_ms: u64) {
        let uptime_s = self.uptime_s(now_ms);
        if !self.diagnostics.record(&self.boot_id, code, uptime_s) {
            return;
        }
        let line = format!(
            "{{\"t\":\"event\",\"bootId\":\"{}\",\"code\":\"{}\",\"uptimeS\":{uptime_s}}}",
            self.boot_id,
            code.as_str()
        );
        self.emit(&line);
    }

    /// The speaker amplifier changed state.
    pub fn on_amp_changed(&mut self, on: bool, now_ms: u64) {
        if on {
            self.boot_log.update(|r| r.counters.amp_cycles += 1);
        }
        let line = format!("{{\"t\":\"amp\",\"on\":{on},\"ms\":{now_ms}}}");
        self.emit(&line);
    }

    pub fn on_free_heap(&mut self, bytes: u32) {
        if self.min_free_heap == 0 || bytes < self.min_free_heap {
            self.min_free_heap = bytes;
            self.boot_log.update(|r| r.min_free_heap = bytes);
        }
    }

    pub fn on_battery_mv(&mut self, mv: u16) {
        self.battery_mv = mv;
        if self.min_battery_mv == 0 || mv < self.min_battery_mv {
            self.min_battery_mv = mv;
            self.boot_log.update(|r| r.min_battery_mv = mv);
        }
    }

    /// Saves counters now; call before a deliberate restart.
    pub fn checkpoint_telemetry(&mut self, now_ms: u64) {
        let uptime_s = self.uptime_s(now_ms);
        self.diagnostics.persist(self.nvs, now_ms);
        self.boot_log.persist(self.nvs, now_ms, uptime_s, true);
    }

    /// Prints every retained boot record and pending event.
    pub fn trace_telemetry(&mut self, now_ms: u64) {
        let uptime_s = self.uptime_s(now_ms);
        self.boot_log.update(|r| r.uptime_s = uptime_s);
        let mut lines: Vec<String> = self
            .boot_log
            .records()
            .iter()
            .map(|r| format!("{{\"t\":\"boot\",\"record\":{}}}", r.to_json()))
            .collect();
        lines.extend(self.diagnostics.pending().iter().map(|e| {
            format!(
                "{{\"t\":\"pending\",\"bootId\":\"{}\",\"code\":\"{}\",\"uptimeS\":{}}}",
                e.boot_id,
                e.code.as_str(),
                e.uptime_s
            )
        }));
        if self.battery_mv != 0 {
            lines.push(format!(
                "{{\"t\":\"battery\",\"mv\":{},\"uptimeS\":{uptime_s}}}",
                self.battery_mv
            ));
        }
        for line in lines {
            self.emit(&line);
        }
    }

    /// Traces how many scans are waiting to be sent, whenever that changes.
    fn trace_waiting(&mut self) {
        let waiting = self.ring.count();
        if self.traced_waiting != Some(waiting) {
            self.traced_waiting = Some(waiting);
            let line = format!("{{\"t\":\"queue\",\"waiting\":{waiting}}}");
            self.emit(&line);
        }
    }

    /// Traces the screen and queue again even if they have not changed.
    pub fn trace_screen(&mut self, now_ms: u64) {
        self.traced_screen.clear();
        self.traced_waiting = None;
        self.trace_waiting();
        self.render(now_ms);
    }

    /// Bench console: drop or restore the station without touching saved settings.
    pub fn bench_set_wifi(&mut self, on: bool, now_ms: u64) {
        self.radio_disabled = !on;
        if on {
            self.wifi
                .connect(&self.config.wifi_ssid, &self.config.wifi_pass);
        } else {
            self.wifi.disconnect_station();
            self.wifi_online = false;
        }
        self.render(now_ms);
    }

    /// Bench console: move the device to another server without erasing its Wi-Fi settings. The
    /// pairing is dropped first, so one server's token never reaches another. Refused while scans
    /// are waiting, which belong to the old server. The caller restarts the device on `true`.
    pub fn bench_set_server(&mut self, url: &str) -> bool {
        if self.ring.count() > 0 {
            return false;
        }
        self.nvs.clear_device_token();
        self.config.device_token.clear();
        self.config.server_url = url.to_owned();
        self.nvs.save(&self.config);
        true
    }

    /// Bench console: a repeatable scanning load for power experiments (experiment 009). Every
    /// `reread_s` the hands-free reader is stopped briefly, so it reads the code in view again.
    /// `muted` keeps the amplifier off through the same load. It runs on battery too (experiment 012).
    pub fn bench_set_load(&mut self, reread_s: u32, muted: bool) {
        self.bench_reread_ms = u64::from(reread_s) * 1000;
        self.bench_muted = muted;
    }

    /// Bench console: play one cue.
    pub fn bench_play(&mut self, cue: AudioCue) {
        self.play(cue);
    }

    pub fn set_fault_signals(&mut self, signals: FaultSignals) {
        self.fault_signals = signals;
    }

    pub fn set_reset_reason(&mut self, reason: DiagnosticCode) {
        self.reset_reason = reason;
    }

    /// Overrides the firmware version reported in pairing and heartbeat requests.
    pub fn set_hub_version(&mut self, version: &str) {
        self.hub_version = version.to_owned();
    }

    /// Pin equal-jitter draws for golden scenario traces (`Some(1000)` => upper bound).
    pub fn set_host_test_retry_permille(&mut self, permille: Option<u32>) {
        self.host_test_permille_override = permille;
    }

    #[doc(hidden)]
    pub fn set_retry_not_before_for_test(&mut self, op: Op, ms: u64) {
        self.retry_state.not_before_ms[op as usize] = ms;
    }

    fn draw_retry_permille(&mut self) -> u32 {
        if let Some(p) = self.host_test_permille_override {
            return p;
        }
        self.retry_rng.next_permille()
    }

    fn apply_retry_outcome(&mut self, op: Op, out: Outcome, ra_ms: Option<u64>, now_ms: u64) {
        let prev = self.retry_state.clone();
        self.retry_state = on_outcome(prev, op, out, ra_ms, now_ms, &mut || {
            self.draw_retry_permille()
        });
    }

    fn outcome_from_http(res: &crate::scanner_ports::HttpCallResult) -> Outcome {
        if !res.transport_ok {
            return Outcome::Unreachable;
        }
        if res.http_status == 429 {
            return Outcome::RateLimited;
        }
        if res.http_status >= 500 {
            return Outcome::Server5xx;
        }
        Outcome::Reachable4xx
    }

    fn retry_after_for_outcome(
        out: Outcome,
        res: &crate::scanner_ports::HttpCallResult,
    ) -> Option<u64> {
        match out {
            Outcome::Server5xx | Outcome::RateLimited => {
                parse_retry_after_ms(res.retry_after.as_deref())
            }
            _ => None,
        }
    }

    fn device_may_send_flush_traffic(&self, now_ms: u64) -> bool {
        if self.storage_recovery_failed
            || self.config.device_token.is_empty()
            || now_ms < self.storage_retry_after_ms
        {
            return false;
        }
        may_send(&self.retry_state, Op::Flush, now_ms)
    }

    fn device_may_send_heartbeat_traffic(&self, now_ms: u64) -> bool {
        if self.config.device_token.is_empty() {
            return false;
        }
        may_send(&self.retry_state, Op::Heartbeat, now_ms)
    }

    pub fn operational_state(&self) -> OperationalState {
        self.state.operational
    }

    pub fn one_d_locked(&self) -> bool {
        self.one_d_locked
    }

    pub fn ui_screen(&self) -> UiScreen {
        self.ui_screen
    }

    /// Offline queue depth for trace/scenario harnesses (used by the scenario trace tests).
    pub fn ring_count(&self) -> usize {
        self.ring.count()
    }

    /// Barcodes in ring order when count ≤ 10; empty when capped (scenario golden format).
    pub fn ring_trace_barcodes(&self) -> Vec<String> {
        if self.ring.count() > 10 {
            return Vec::new();
        }
        self.ring
            .peek_batch(crate::ring_buffer::RING_CAPACITY)
            .iter()
            .map(|rec| c_str_from_fixed(&rec.barcode))
            .collect()
    }

    pub fn active_direction(&self) -> Direction {
        self.state.active_direction
    }

    pub fn manual_retrigger_pending(&self) -> bool {
        self.manual_retrigger_pending
    }

    pub fn trigger_continuous_mode(&self) -> bool {
        self.trigger_continuous
    }

    pub fn ap_suffix_for_test(&self) -> &str {
        &self.ap_suffix
    }

    /// Host tests: paired + empty token without `enter_pairing` (NVS/client token gate).
    pub fn corrupt_device_token_for_test(&mut self) {
        self.nvs.clear_device_token();
        self.config.device_token.clear();
        self.client.set_device_token("");
    }

    fn apply_hub_config(&mut self, cfg: &DeviceHubConfigParsed) {
        if !cfg.label.is_empty() {
            self.config.label = cfg.label.clone();
        }
        self.config.default_direction = Self::parse_direction_string(&cfg.default_direction);
        self.config.inactivity_revert_s = cfg.inactivity_revert_seconds;
        self.config.commit_mode = Self::parse_commit_mode(&cfg.commit_mode);
        self.config.config_version = cfg.config_version;
        self.state.default_direction = self.config.default_direction;
        self.state.inactivity_revert_seconds = self.config.inactivity_revert_s;
        self.state.commit_mode = self.config.commit_mode;
        self.state.config_version = self.config.config_version;
    }

    fn parse_direction_string(dir: &str) -> Direction {
        if dir == "stock_in" {
            Direction::StockIn
        } else {
            Direction::StockOut
        }
    }

    fn parse_commit_mode(mode: &str) -> CommitMode {
        if mode == "immediate" {
            CommitMode::Immediate
        } else {
            CommitMode::Queue
        }
    }

    fn sync_wifi_online_from_station(&mut self) {
        if self.wifi.is_connected() {
            self.wifi_online = true;
        }
    }

    fn handle_portal_submission(&mut self, submission: &CaptivePortalSubmission, now_ms: u64) {
        self.config.wifi_ssid = submission.wifi_ssid.clone();
        self.config.wifi_pass = submission.wifi_pass.clone();
        if !submission.server_url.is_empty() {
            self.config.server_url = submission.server_url.clone();
        }
        self.nvs.save(&self.config);
        self.client.set_server_url(&self.config.server_url);

        self.portal.stop();
        self.portal_active = false;
        self.wifi_update_mode = false;
        self.wifi
            .connect(&self.config.wifi_ssid, &self.config.wifi_pass);

        if !submission.pairing_code.is_empty() && is_pairing_code(&submission.pairing_code) {
            let mut paired = PairCompleteParsed::default();
            let res = self.client.complete_pairing(
                &submission.pairing_code,
                &self.config.label,
                &self.hub_version,
                &self.boot_id,
                &mut paired,
            );
            if res.http_status == 201 && !paired.device_token.is_empty() {
                self.finish_pairing_success(&paired, now_ms);
                return;
            }
            self.enter_pairing(now_ms);
            return;
        }

        if !self.config.device_token.is_empty() {
            self.enter_paired(now_ms);
            return;
        }
        self.enter_pairing(now_ms);
    }

    fn finish_pairing_success(&mut self, paired: &PairCompleteParsed, now_ms: u64) {
        if !self.ring.clear_all() {
            self.show_pairing_cant_connect(now_ms);
            return;
        }
        self.config.device_token = paired.device_token.clone();
        self.apply_hub_config(&paired.config);
        self.connected_household_name = paired.household_name.clone();
        self.nvs.save(&self.config);
        self.client.set_device_token(&self.config.device_token);
        self.device_revoked = false;
        self.retry_state = RetryState::default();
        self.state.operational = OperationalState::Paired;
        self.scanner.enable_1d_only(true);
        self.apply_continuous_mode();
        self.one_d_locked = true;
        self.state.active_direction = self.config.default_direction;
        self.state.default_direction = self.config.default_direction;
        self.state.on_scan_or_activity(now_ms);
        self.ui_screen = UiScreen::SConnected;
        self.transient_until_ms = now_ms + TRANSIENT_SCAN_MS;
        self.play(AudioCue::AscendingPairSuccess);
        self.render(now_ms);
    }

    fn show_pairing_code_expired(&mut self, now_ms: u64) {
        self.ui_screen = UiScreen::SPairingExpired;
        self.transient_until_ms = now_ms + TRANSIENT_SCAN_MS;
        self.play(AudioCue::TripleErrorBuzz);
        self.render(now_ms);
    }

    fn show_pairing_too_many_tries(&mut self, now_ms: u64) {
        self.ui_screen = UiScreen::SPairingTooManyTries;
        self.transient_until_ms = now_ms + TRANSIENT_SCAN_MS;
        self.play(AudioCue::ScanBeepLowTick);
        self.render(now_ms);
    }

    fn show_pairing_code_not_accepted(&mut self, now_ms: u64) {
        self.ui_screen = UiScreen::SPairingCodeNotAccepted;
        self.transient_until_ms = now_ms + TRANSIENT_SCAN_MS;
        self.play(AudioCue::TripleErrorBuzz);
        self.render(now_ms);
    }

    fn show_pairing_cant_connect(&mut self, now_ms: u64) {
        self.ui_screen = UiScreen::SPairingCantConnect;
        self.transient_until_ms = now_ms + TRANSIENT_SCAN_MS;
        self.play(AudioCue::TripleErrorBuzz);
        self.render(now_ms);
    }

    fn handle_device_auth_401(&mut self, http_body: &str, now_ms: u64, op: Op) {
        const KEEP_QUEUE_ON_SERVER_UNAUTHORIZED_401: bool = true;
        // #379 — re-pair still discards the queue in finish_pairing_success until ruled otherwise.

        use crate::protocol_json::{classify_device_auth_401, DeviceAuth401Kind};

        match classify_device_auth_401(http_body) {
            DeviceAuth401Kind::DeviceRevoked => {
                let _ = self.ring.clear_all();
                self.nvs.clear_device_token();
                self.config.device_token.clear();
                self.client.set_device_token("");
                self.device_revoked = true;
                self.apply_continuous_mode();
                self.connected_household_name.clear();
                self.ui_screen = UiScreen::S7HardError;
                self.play(AudioCue::TripleErrorBuzz);
                self.render(now_ms);
            }
            DeviceAuth401Kind::ServerCoded => {
                self.nvs.clear_device_token();
                self.config.device_token.clear();
                self.client.set_device_token("");
                self.device_revoked = false;
                if !KEEP_QUEUE_ON_SERVER_UNAUTHORIZED_401 {
                    let _ = self.ring.clear_all();
                }
                self.connected_household_name.clear();
                self.enter_pairing(now_ms);
            }
            DeviceAuth401Kind::NoParseableCode => {
                self.device_revoked = false;
                self.apply_retry_outcome(op, Outcome::Unauth401NoCode, None, now_ms);
                self.render(now_ms);
            }
        }
    }

    fn try_pairing_barcode(&mut self, raw_line: &str, now_ms: u64) {
        let mut paired = PairCompleteParsed::default();
        let norm = normalize_scan(raw_line).unwrap_or_else(|| trim_ascii(raw_line));
        let res = self.client.complete_pairing(
            &norm,
            &self.config.label,
            &self.hub_version,
            &self.boot_id,
            &mut paired,
        );
        if res.http_status == 201 && !paired.device_token.is_empty() {
            self.finish_pairing_success(&paired, now_ms);
            return;
        }
        if pairing_complete_failure_is_expired(res.transport_ok, res.http_status, &res.body) {
            self.show_pairing_code_expired(now_ms);
            return;
        }
        if pairing_complete_failure_is_rate_limited(res.transport_ok, res.http_status, &res.body) {
            self.show_pairing_too_many_tries(now_ms);
            return;
        }
        if pairing_complete_failure_is_client_rejected(res.transport_ok, res.http_status, &res.body)
        {
            self.show_pairing_code_not_accepted(now_ms);
            return;
        }
        self.show_pairing_cant_connect(now_ms);
    }

    /// Hands-free while docked on USB power, paired, still and done joining Wi-Fi; otherwise the
    /// reader follows the trigger.
    fn apply_continuous_mode(&mut self) {
        // The bench load also reads off the dock, so a battery-only run needs no one holding a button.
        let unattended = self.docked_hands_free() || self.bench_reread_ms > 0;
        let hands_free = unattended && !self.moving && !self.wifi.is_joining();
        let resting = self.bench_reread_ms > 0
            && self.last_tick_ms % self.bench_reread_ms < BENCH_REREAD_REST_MS;
        let want = (hands_free && !resting) || self.trigger_continuous;
        if want != self.continuous_applied {
            self.continuous_applied = want;
            self.scanner.set_continuous_mode(want);
        }
    }

    /// On a slow display, give a single online scan time to finish before drawing progress.
    pub fn set_upload_progress_delay_ms(&mut self, delay_ms: u64) {
        self.upload_progress_delay_ms = delay_ms;
    }

    /// A USB-powered handheld scanner can have a cable without being docked.
    pub fn set_trigger_only(&mut self, enabled: bool) {
        self.trigger_only = enabled;
    }

    fn docked_hands_free(&self) -> bool {
        let paired = self.state.operational == OperationalState::Paired && !self.device_revoked;
        !self.trigger_only && paired && self.last_vbus
    }

    fn play(&mut self, cue: AudioCue) {
        if cue != AudioCue::Silent {
            self.boot_log.update(|r| r.counters.cues += 1);
            let muted = if self.bench_muted {
                ",\"muted\":true"
            } else {
                ""
            };
            let line = format!(
                "{{\"t\":\"cue\",\"cue\":\"{cue:?}\",\"ms\":{}{muted}}}",
                self.last_tick_ms
            );
            self.emit(&line);
            if !self.bench_muted {
                self.feedback.play(cue);
            }
        }
    }

    fn enter_unprovisioned(&mut self, now_ms: u64) {
        self.state.operational = OperationalState::Unprovisioned;
        self.ui_screen = UiScreen::S0Unprovisioned;
        self.one_d_locked = false;
        self.scanner.enable_1d_only(false);
        self.apply_continuous_mode();
        self.wifi.disconnect_station();
        if !self.portal_active {
            self.portal.start(&self.ap_suffix);
            self.portal_active = true;
        }
        self.state.wake_backlight(now_ms);
        self.render(now_ms);
    }

    fn enter_pairing(&mut self, now_ms: u64) {
        self.state.operational = OperationalState::Pairing;
        self.ui_screen = UiScreen::S1Pairing;
        self.scanner.enable_1d_only(false);
        self.apply_continuous_mode();
        self.one_d_locked = false;
        if self.portal_active {
            self.portal.stop();
            self.portal_active = false;
        }
        self.render(now_ms);
    }

    fn enter_paired(&mut self, now_ms: u64) {
        self.state.operational = OperationalState::Paired;
        self.ui_screen = UiScreen::S2Idle;
        self.scanner.enable_1d_only(true);
        self.apply_continuous_mode();
        self.one_d_locked = true;
        self.state.active_direction = self.config.default_direction;
        self.state.default_direction = self.config.default_direction;
        self.state.on_scan_or_activity(now_ms);
        self.render(now_ms);
    }

    pub fn begin(&mut self, now_ms: u64, hw_random_nonce: u32, mac_override: &str) {
        self.boot_ms = now_ms;
        self.storage_retry_after_ms = 0;
        let mac = if mac_override.is_empty() {
            "00:00:00:00:00:00"
        } else {
            mac_override
        };
        self.ap_suffix = ap_suffix_from_mac_address(mac);
        self.device_revoked = false;
        self.retry_state = RetryState::default();
        let seed =
            (hw_random_nonce as u64).wrapping_shl(32) ^ now_ms ^ (self.config.boot_count as u64);
        self.retry_rng = SplitMix64::new(seed);
        self.host_test_permille_override = None;
        #[cfg(test)]
        {
            self.host_test_permille_override = Some(1000);
        }
        self.last_buffer_full_buzz_ms = None;
        self.wifi_button_hold_active = false;
        self.wifi_button_hold_erase = false;

        self.scanner.begin();
        self.display.begin();
        self.feedback.begin();
        self.power.begin();
        self.wifi.begin();

        if self.nvs.load(&mut self.config) {
            self.client.set_server_url(&self.config.server_url);
            self.client.set_device_token(&self.config.device_token);
        }

        self.config.boot_count += 1;
        let boot_saved = self.nvs.save(&self.config);

        if hw_random_nonce != 0 {
            self.boot_id = format!(
                "b{}-{}-{:08x}",
                self.config.boot_count, now_ms, hw_random_nonce
            );
        } else {
            self.boot_id = format!("b{}-{}", self.config.boot_count, now_ms);
        }

        self.diagnostics
            .load(self.nvs.stockbot_get_str(JOURNAL_KEY));
        self.record_event(self.reset_reason, now_ms);

        // A repeated boot counter can reuse a server idempotency key.
        self.storage_recovery_failed = !self.ring.recover_from_storage() || !boot_saved;
        self.ring
            .seed_id_counter_from_records(self.config.boot_count);
        if self.storage_recovery_failed {
            self.storage_state = StorageState::Refused;
        }
        if let Some(code) = self.storage_state.event() {
            self.record_event(code, now_ms);
        }
        self.diagnostics.persist(self.nvs, now_ms);

        self.boot_log.load(self.nvs.stockbot_get_str(BOOT_LOG_KEY));
        self.boot_log.start(BootRecord {
            boot_id: self.boot_id.clone(),
            build: self.build_info.clone(),
            reset: self.reset_reason,
            storage: self.storage_state,
            uptime_s: 0,
            counters: Counters::default(),
            min_free_heap: self.min_free_heap,
            min_battery_mv: self.min_battery_mv,
        });
        self.boot_log.persist(self.nvs, now_ms, 0, true);
        if let Some(record) = self.boot_log.current() {
            let line = format!("{{\"t\":\"boot\",\"record\":{}}}", record.to_json());
            self.emit(&line);
        }

        if self.config.wifi_ssid.is_empty() {
            self.enter_unprovisioned(now_ms);
            return;
        }
        self.wifi
            .connect(&self.config.wifi_ssid, &self.config.wifi_pass);
        if self.config.device_token.is_empty() {
            self.enter_pairing(now_ms);
            return;
        }
        self.enter_paired(now_ms);
    }

    fn hold_result(&mut self, duration_ms: u64, now_ms: u64) {
        self.transient_until_ms = now_ms + duration_ms;
        self.unsettled_hold = Some((self.transient_until_ms, duration_ms));
    }

    /// Restarts a new result's timer from `now_ms`. The board loop calls this with a fresh clock
    /// reading after each pass, so time spent waiting for the server does not count against how
    /// long the answer stays on screen. The duplicate cooldown restarts too: the product is usually
    /// still in front of the reader when the answer's cue plays.
    pub fn settle_screen_timer(&mut self, now_ms: u64) {
        if let Some((deadline, duration_ms)) = self.unsettled_hold.take() {
            if !self.client.background_scans() {
                self.cooldown.last_accept_ms = now_ms;
            }
            if self.transient_until_ms == deadline {
                self.transient_until_ms = now_ms + duration_ms;
            }
        }
    }

    fn render(&mut self, now_ms: u64) {
        self.upload_progress_at = None;
        let transient = now_ms < self.transient_until_ms
            && matches!(
                self.ui_screen,
                UiScreen::S3ScanResult
                    | UiScreen::S4UnknownBarcode
                    | UiScreen::S5OfflineBuffered
                    | UiScreen::S8OfflineSent
                    | UiScreen::S6DockReminder
                    | UiScreen::S7OfflineBufferRefused
                    | UiScreen::SStorageUnavailable
                    | UiScreen::SConnected
                    | UiScreen::SPairingExpired
                    | UiScreen::SPairingTooManyTries
                    | UiScreen::SPairingCodeNotAccepted
                    | UiScreen::SPairingCantConnect
            );

        if transient {
            // keep transient screen
        } else if self.wifi_button_hold_active {
            self.ui_screen = if self.wifi_button_hold_erase {
                UiScreen::SWifiButtonHoldErase
            } else {
                UiScreen::SWifiButtonHold
            };
        } else if self.wifi_update_mode && self.portal_active {
            self.ui_screen = UiScreen::SWifiSetup;
        } else if self.state.operational == OperationalState::Paired && self.storage_recovery_failed
        {
            self.ui_screen = UiScreen::SStorageUnavailable;
        } else if self.device_revoked || self.ring.is_full() {
            self.ui_screen = UiScreen::S7HardError;
        } else if self.state.operational == OperationalState::Unprovisioned {
            self.ui_screen = UiScreen::S0Unprovisioned;
        } else if self.state.operational == OperationalState::Pairing {
            self.ui_screen = UiScreen::S1Pairing;
        } else {
            self.ui_screen = UiScreen::S2Idle;
        }

        let mut input = DisplayModelInput {
            screen: self.ui_screen,
            commit_mode: self.state.commit_mode,
            active_direction: self.state.active_direction,
            default_direction: self.state.default_direction,
            inactivity_revert_seconds: self.state.inactivity_revert_seconds,
            last_activity_ms: self.state.last_activity_ms,
            now_ms,
            offline_queue_count: self.ring.count(),
            buffer_full: self.ring.is_full(),
            device_revoked: self.device_revoked,
            pairing_ap_suffix: self.ap_suffix.clone(),
            connected_label: self.config.label.clone(),
            household_name: self.connected_household_name.clone(),
            last_scan: self.last_scan.clone(),
            show_revert_countdown: self.state.active_direction != self.state.default_direction,
            vbus_present: false,
            battery_pct: None,
        };

        let ps = self.power.read();
        input.vbus_present = ps.vbus_present;
        input.battery_pct = ps.battery_pct;

        let mut bands = build_display_model(&input);
        if self.ui_screen == UiScreen::S5OfflineBuffered && self.uploading.is_some() {
            bands.band2_line1 = "Saved".into();
            bands.band3 = format!("Sending {}…", self.ring.count());
        }

        if ps.vbus_present {
            let mut right = if self.wifi_online {
                "Wi-Fi".to_owned()
            } else {
                "OFFLINE".to_owned()
            };
            if let Some(pct) = ps.battery_pct {
                right.push(' ');
                right.push_str(&battery_bars(pct));
            }
            bands.band1_right = right;
        } else if let Some(pct) = ps.battery_pct {
            bands.band1_right = battery_bars(pct);
        }

        apply_display_band_colors(&mut bands);
        self.display.set_backlight(self.state.backlight);
        self.display.render(&bands);
        self.trace_screen_change(&bands);
    }

    fn trace_screen_change(&mut self, bands: &DisplayBands) {
        if self.trace.is_none() {
            return;
        }
        // These screens put product, household or barcode text in the middle band.
        let private = matches!(
            self.ui_screen,
            UiScreen::S3ScanResult
                | UiScreen::S4UnknownBarcode
                | UiScreen::S5OfflineBuffered
                | UiScreen::S7OfflineBufferRefused
                | UiScreen::SConnected
        );
        let clean = |text: &str| mask_long_digit_runs(text).replace(['"', '\\'], "'");
        let middle = if private {
            String::new()
        } else {
            clean(&format!("{} {}", bands.band2_line1, bands.band2_line2))
        };
        let line = format!(
            "{{\"t\":\"screen\",\"screen\":\"{:?}\",\"top\":\"{}\",\"middle\":\"{}\",\"bottom\":\"{}\"}}",
            self.ui_screen,
            clean(&bands.band1),
            middle.trim(),
            clean(&bands.band3),
        );
        if line != self.traced_screen {
            self.emit(&line);
            self.traced_screen = line;
        }
    }

    fn handle_control_barcode(&mut self, kind: BarcodeKind, now_ms: u64) {
        if kind == BarcodeKind::ControlStockIn {
            self.state.set_direction(Direction::StockIn, now_ms, true);
            self.play(AudioCue::RisingTwoTone);
        } else if kind == BarcodeKind::ControlStockOut {
            self.state.set_direction(Direction::StockOut, now_ms, true);
            self.play(AudioCue::FallingTwoTone);
        }
        self.ui_screen = UiScreen::S2Idle;
        self.render(now_ms);
    }

    fn handle_product_scan(&mut self, barcode: &str, manual_retrigger: bool, now_ms: u64) -> bool {
        if self.storage_recovery_failed {
            self.feedback_offline_buffer_refused(barcode, now_ms);
            return false;
        }
        // A quiet interval from the U173 does not prove the item left view.
        if self.trigger_only {
            if self.cooldown.last_barcode == barcode {
                return true;
            }
        } else if !accept_with_duplicate_cooldown(
            &mut self.cooldown,
            barcode,
            self.state.active_direction,
            now_ms,
            manual_retrigger,
        ) {
            return true;
        }
        self.state.on_scan_or_activity(now_ms);

        let captured = self.ring.enqueue(
            barcode,
            self.state.active_direction,
            now_ms,
            self.config.boot_count,
        );
        if let Err(error) = captured {
            if error == crate::RingEnqueueError::PersistFailed {
                self.storage_recovery_failed = true;
                self.record_event(DiagnosticCode::StorageWriteFailed, now_ms);
            }
            self.feedback_offline_buffer_refused(barcode, now_ms);
            return false;
        }
        if self.trigger_only {
            barcode.clone_into(&mut self.cooldown.last_barcode);
        }
        self.boot_log.update(|r| r.counters.scans_accepted += 1);

        if self.client.background_scans() {
            self.latest_capture = captured.ok();
            self.last_scan.barcode = barcode.to_owned();
            self.last_scan.direction = self.state.active_direction;
            self.ui_screen = UiScreen::S5OfflineBuffered;
            self.hold_result(SCAN_RESULT_MS, now_ms);
            self.play(AudioCue::ScanBeepLowTick);
            if self.upload_progress_delay_ms > 0
                && self.ring.count() == 1
                && self.wifi.is_connected()
                && !self.radio_disabled
                && self.device_may_send_flush_traffic(now_ms)
            {
                self.upload_progress_at =
                    Some(now_ms.saturating_add(self.upload_progress_delay_ms));
            } else {
                self.render(now_ms);
            }
            return true;
        }

        if !self.wifi_online {
            self.last_scan.barcode = barcode.to_owned();
            self.last_scan.direction = self.state.active_direction;
            self.ui_screen = UiScreen::S5OfflineBuffered;
            self.offline_notice_pending = true;
            self.hold_result(SCAN_RESULT_MS, now_ms);
            self.play(AudioCue::ScanBeepLowTick);
            self.render(now_ms);
            return true;
        }

        if !self.device_may_send_flush_traffic(now_ms) {
            self.last_scan.barcode = barcode.to_owned();
            self.last_scan.direction = self.state.active_direction;
            self.ui_screen = UiScreen::S5OfflineBuffered;
            self.offline_notice_pending = true;
            self.hold_result(SCAN_RESULT_MS, now_ms);
            self.play(AudioCue::ScanBeepLowTick);
            self.render(now_ms);
            return true;
        }

        while self.ring.count() > 0 {
            let batch = self.ring.peek_batch(1);
            let record = &batch[0];
            let show_ui = c_str_from_fixed(&record.barcode) == barcode;

            if !self.device_may_send_flush_traffic(now_ms) {
                self.last_scan.barcode = barcode.to_owned();
                self.last_scan.direction = self.state.active_direction;
                self.ui_screen = UiScreen::S5OfflineBuffered;
                self.offline_notice_pending = true;
                self.hold_result(SCAN_RESULT_MS, now_ms);
                self.play(AudioCue::ScanBeepLowTick);
                self.render(now_ms);
                return true;
            }

            let mut parsed = crate::protocol_json::ParsedDeviceScanResponse::default();
            let age_ms = ring_scan_age_ms(record, now_ms);
            let time_approx = record.scanned_ms == 0;
            let http =
                self.client
                    .send_scan(record, &self.boot_id, age_ms, time_approx, &mut parsed);
            self.wifi_online = http.transport_ok && (200..500).contains(&http.http_status);

            if http.http_status == 401 {
                self.handle_device_auth_401(&http.body, now_ms, Op::Flush);
                return false;
            }

            if http_failure_is_retryable(http.http_status, http.transport_ok) {
                let out = Self::outcome_from_http(&http);
                let ra = Self::retry_after_for_outcome(out, &http);
                self.apply_retry_outcome(Op::Flush, out, ra, now_ms);
                self.last_scan.barcode = barcode.to_owned();
                self.last_scan.direction = self.state.active_direction;
                self.ui_screen = UiScreen::S5OfflineBuffered;
                self.offline_notice_pending = true;
                self.hold_result(SCAN_RESULT_MS, now_ms);
                self.play(AudioCue::ScanBeepLowTick);
                self.render(now_ms);
                return true;
            }

            if !(200..300).contains(&http.http_status) {
                self.apply_retry_outcome(Op::Flush, Outcome::Reachable4xx, None, now_ms);
                break;
            }

            if scan_delivery_status_should_ack(&parsed.status) {
                self.apply_retry_outcome(Op::Flush, Outcome::Ok, None, now_ms);
                if !self
                    .ring
                    .acknowledge(&c_str_from_fixed(&record.client_scan_id))
                {
                    self.storage_retry_after_ms = now_ms.saturating_add(5_000);
                    self.last_scan.barcode = barcode.to_owned();
                    self.last_scan.direction = self.state.active_direction;
                    self.ui_screen = UiScreen::S5OfflineBuffered;
                    self.offline_notice_pending = true;
                    self.hold_result(SCAN_RESULT_MS, now_ms);
                    self.play(AudioCue::ScanBeepLowTick);
                    self.render(now_ms);
                    return true;
                }
            } else {
                self.apply_retry_outcome(Op::Flush, Outcome::Reachable4xx, None, now_ms);
                break;
            }

            if !show_ui {
                continue;
            }

            self.last_scan.barcode = barcode.to_owned();
            self.last_scan.direction = self.state.active_direction;
            self.show_scan_answer(&parsed, true);
            self.hold_result(SCAN_RESULT_MS, now_ms);
            self.render(now_ms);
            return true;
        }

        true
    }

    /// One buzz per presentation: a code the reader keeps seeing does not keep buzzing.
    fn buzz_rejected_code(&mut self, now_ms: u64) {
        let fresh = self
            .last_rejected_code_ms
            .is_none_or(|last| now_ms.saturating_sub(last) >= REJECTED_CODE_QUIET_MS);
        self.last_rejected_code_ms = Some(now_ms);
        if fresh {
            self.play(AudioCue::TripleErrorBuzz);
        }
    }

    fn feedback_offline_buffer_refused(&mut self, barcode: &str, now_ms: u64) {
        self.boot_log.update(|r| r.counters.scans_refused += 1);
        self.record_event(DiagnosticCode::ScanRefused, now_ms);
        self.last_scan.barcode = barcode.to_owned();
        self.ui_screen = if self.storage_recovery_failed {
            UiScreen::SStorageUnavailable
        } else {
            UiScreen::S7OfflineBufferRefused
        };
        self.transient_until_ms = now_ms + BUFFER_REFUSAL_TRANSIENT_MS;
        let buzz = self
            .last_buffer_full_buzz_ms
            .map(|last| now_ms - last >= BUFFER_FULL_FEEDBACK_MIN_INTERVAL_MS)
            .unwrap_or(true);
        if buzz {
            self.last_buffer_full_buzz_ms = Some(now_ms);
            self.play(AudioCue::TripleErrorBuzz);
        }
        self.render(now_ms);
    }

    pub fn on_barcode_line(&mut self, raw_line: &str, manual_retrigger: bool, now_ms: u64) {
        let stand_in = self.bench_reread_ms > 0
            && classify_barcode(raw_line, OperationalState::Paired) == BarcodeKind::RejectedNon1D;
        let raw_line = if stand_in {
            BENCH_LOAD_BARCODE
        } else {
            raw_line
        };
        if self.state.is_scan_suppressed(now_ms) {
            return;
        }
        // A read the reader latched just before the guard turned it off is dropped too.
        if self.docked_hands_free() && self.moving && !self.trigger_continuous {
            return;
        }

        if self.device_revoked {
            let norm = normalize_scan(raw_line).unwrap_or_else(|| trim_ascii(raw_line));
            if is_pairing_code(&norm) {
                self.try_pairing_barcode(raw_line, now_ms);
            }
            return;
        }

        let kind = classify_barcode(raw_line, self.state.operational);

        if self.state.operational == OperationalState::Pairing && kind == BarcodeKind::PairingCode {
            self.try_pairing_barcode(raw_line, now_ms);
            return;
        }

        if self.ring.is_full() && self.state.operational == OperationalState::Paired {
            if matches!(
                kind,
                BarcodeKind::Product | BarcodeKind::ControlStockIn | BarcodeKind::ControlStockOut
            ) {
                self.feedback_offline_buffer_refused(&trim_ascii(raw_line), now_ms);
            }
            return;
        }

        if self.state.operational == OperationalState::Unprovisioned {
            let mut setup = crate::protocol_json::SetupQrParsed::default();
            if kind == BarcodeKind::SetupPayload && parse_setup_qr_payload(raw_line, &mut setup) {
                self.config.wifi_ssid = setup.ssid.clone();
                self.config.wifi_pass = setup.pass.clone();
                if !setup.url.is_empty() {
                    self.config.server_url = setup.url.clone();
                }
                self.nvs.save(&self.config);
                self.client.set_server_url(&self.config.server_url);
                self.wifi
                    .connect(&self.config.wifi_ssid, &self.config.wifi_pass);
                if !setup.code.is_empty() && is_pairing_code(&setup.code) {
                    let mut paired = PairCompleteParsed::default();
                    let res = self.client.complete_pairing(
                        &setup.code,
                        &self.config.label,
                        &self.hub_version,
                        &self.boot_id,
                        &mut paired,
                    );
                    if res.http_status == 201 && !paired.device_token.is_empty() {
                        self.finish_pairing_success(&paired, now_ms);
                        return;
                    }
                }
                self.enter_pairing(now_ms);
            }
            return;
        }

        if self.state.operational == OperationalState::Pairing {
            return;
        }

        if matches!(
            kind,
            BarcodeKind::ControlStockIn | BarcodeKind::ControlStockOut
        ) {
            self.handle_control_barcode(kind, now_ms);
            return;
        }
        if kind == BarcodeKind::Product {
            let _ = self.handle_product_scan(&trim_ascii(raw_line), manual_retrigger, now_ms);
        }
        // The reader beeps for any code it decodes, so one that goes nowhere needs its own sound.
        if kind == BarcodeKind::RejectedNon1D && self.state.operational == OperationalState::Paired
        {
            self.buzz_rejected_code(now_ms);
        }
    }

    fn apply_mode_button_hold_phase(&mut self, phase: ModeButtonHoldPhase, now_ms: u64) {
        self.wifi_button_hold_active = true;
        self.wifi_button_hold_erase = phase == ModeButtonHoldPhase::EraseWarning;
        self.state.wake_backlight(now_ms);
        self.render(now_ms);
    }

    fn clear_mode_button_hold_ui(&mut self) {
        self.wifi_button_hold_active = false;
        self.wifi_button_hold_erase = false;
        self.mode_button_shown_phase = None;
    }

    fn execute_factory_reset_from_hold(&mut self, now_ms: u64) {
        if !self.ring.clear_all() {
            return;
        }
        self.nvs.factory_reset();
        self.config = NvsConfig::default();
        self.device_revoked = false;
        self.retry_state = RetryState::default();
        self.last_buffer_full_buzz_ms = None;
        self.cooldown = DuplicateCooldownState::default();
        self.client.set_device_token("");
        self.enter_unprovisioned(now_ms);
    }

    fn execute_wifi_setup_from_hold(&mut self, now_ms: u64) {
        self.wifi_update_mode = true;
        self.portal.start(&self.ap_suffix);
        self.portal_active = true;
        self.ui_screen = UiScreen::SWifiSetup;
        self.state.wake_backlight(now_ms);
        self.render(now_ms);
    }

    pub fn on_mode_button_down(&mut self, now_ms: u64) {
        self.mode_button_tracker.on_press(now_ms);
        self.mode_button_shown_phase = None;
    }

    pub fn on_mode_button_hold_poll(&mut self, now_ms: u64) {
        if !self.mode_button_tracker.is_down() {
            return;
        }
        if self.mode_button_tracker.held_ms(now_ms) < 500 {
            return;
        }
        if let Some(phase) = self.mode_button_tracker.on_hold_progress(now_ms) {
            if self.mode_button_shown_phase != Some(phase) {
                self.mode_button_shown_phase = Some(phase);
                self.apply_mode_button_hold_phase(phase, now_ms);
            }
        }
    }

    pub fn on_mode_button_up(&mut self, now_ms: u64) {
        let action = self.mode_button_tracker.on_release(now_ms);
        self.clear_mode_button_hold_ui();
        match action {
            ModeButtonReleaseAction::ShortPress => self.on_mode_button_short_press(now_ms),
            ModeButtonReleaseAction::WifiSetup => self.execute_wifi_setup_from_hold(now_ms),
            ModeButtonReleaseAction::FactoryReset => self.execute_factory_reset_from_hold(now_ms),
            ModeButtonReleaseAction::None => {}
        }
    }

    pub fn on_mode_button_short_press(&mut self, now_ms: u64) {
        let result = self.state.on_mode_button_press(now_ms);
        if result.woke_backlight {
            self.render(now_ms);
            return;
        }
        if result.toggled_direction {
            let cue = match result.chime {
                ModeChime::RisingStockIn => AudioCue::RisingTwoTone,
                _ => AudioCue::FallingTwoTone,
            };
            self.play(cue);
            self.ui_screen = UiScreen::S2Idle;
            self.render(now_ms);
        }
    }

    pub fn on_mode_button_hold_tick(&mut self, hold_ms: u64, now_ms: u64) {
        let phase = if hold_ms >= 10_000 {
            ModeButtonHoldPhase::EraseWarning
        } else if hold_ms >= 5000 {
            ModeButtonHoldPhase::WifiSetupHold
        } else {
            ModeButtonHoldPhase::None
        };
        if phase == ModeButtonHoldPhase::None {
            if self.mode_button_shown_phase.is_some() {
                self.clear_mode_button_hold_ui();
                self.render(now_ms);
            }
            return;
        }
        if self.mode_button_shown_phase != Some(phase) {
            self.mode_button_shown_phase = Some(phase);
            self.apply_mode_button_hold_phase(phase, now_ms);
        }
    }

    pub fn on_mode_button_hold(&mut self, hold_ms: u64, now_ms: u64) {
        self.clear_mode_button_hold_ui();
        let gesture = ScannerState::classify_button_hold(hold_ms);
        if gesture == ButtonHoldGesture::FactoryReset {
            self.execute_factory_reset_from_hold(now_ms);
            return;
        }
        if gesture == ButtonHoldGesture::WifiUpdate {
            self.execute_wifi_setup_from_hold(now_ms);
        }
    }

    /// One accelerometer reading in milli-g (#744). While docked hands-free, a moving board stops
    /// the reader until it has been still for [`crate::motion::MOTION_HOLD_MS`]; holding the
    /// trigger still scans.
    pub fn on_accel_sample(&mut self, accel_mg: [i32; 3], now_ms: u64) {
        self.motion.sample(accel_mg, now_ms);
        self.moving = self.motion.is_moving(now_ms);
        self.apply_continuous_mode();
    }

    pub fn on_trigger_button_changed(&mut self, pressed: bool, now_ms: u64) {
        if pressed {
            self.state.wake_backlight(now_ms);
            // Clear on the rising edge so a delayed read after release stays suppressed.
            if self.trigger_only && !self.trigger_continuous {
                self.cooldown.last_barcode.clear();
            }
            self.manual_retrigger_pending = true;
            self.trigger_continuous = true;
            self.apply_continuous_mode();
            self.render(now_ms);
            return;
        }
        self.trigger_continuous = false;
        self.apply_continuous_mode();
    }

    fn show_scan_answer(&mut self, parsed: &crate::ParsedDeviceScanResponse, cue: bool) {
        self.last_scan.known = parsed.known;
        self.last_scan.product_name = if parsed.product_name_is_null {
            String::new()
        } else {
            parsed.product_name.clone()
        };
        self.last_scan.status = parse_scan_status_kind(&parsed.scan_status);
        self.last_scan.queued_count = parsed.queued_count;
        self.last_scan.on_hand = parsed.on_hand;
        self.last_scan.delta = parsed.delta;
        self.last_scan.backfilled = parsed.backfilled;

        if !parsed.known || parsed.scan_status == "flagged" {
            self.ui_screen = UiScreen::S4UnknownBarcode;
            let preview = DisplayModelInput {
                screen: UiScreen::S4UnknownBarcode,
                last_scan: self.last_scan.clone(),
                ..Default::default()
            };
            if cue {
                self.play(build_display_model(&preview).audio);
            }
        } else {
            self.ui_screen = UiScreen::S3ScanResult;
            let preview = DisplayModelInput {
                screen: UiScreen::S3ScanResult,
                commit_mode: self.state.commit_mode,
                last_scan: self.last_scan.clone(),
                ..Default::default()
            };
            let bands = build_display_model(&preview);
            if cue {
                self.play(bands.audio);
            }
            self.feedback
                .flash_led_for_scan(self.state.active_direction == Direction::StockIn);
        }
    }

    fn drive_upload(&mut self, now_ms: u64) {
        if let Some(id) = self.uploading.as_ref() {
            let Some((http, answer)) = self.client.poll_scan() else {
                return;
            };
            let latest = self.latest_capture.as_ref() == Some(id);
            let id = self.uploading.take().unwrap();
            if http.http_status == 401 {
                self.handle_device_auth_401(&http.body, now_ms, Op::Flush);
                return;
            }
            if !http.transport_ok
                || !(200..300).contains(&http.http_status)
                || answer.id != id
                || !scan_delivery_status_should_ack(&answer.status)
            {
                let out = Self::outcome_from_http(&http);
                self.apply_retry_outcome(
                    Op::Flush,
                    out,
                    Self::retry_after_for_outcome(out, &http),
                    now_ms,
                );
                self.storage_retry_after_ms = now_ms.saturating_add(1000);
                self.render(now_ms);
                return;
            }
            self.apply_retry_outcome(Op::Flush, Outcome::Ok, None, now_ms);
            if !self.ring.acknowledge(&id) {
                self.storage_recovery_failed = true;
                self.storage_retry_after_ms = now_ms.saturating_add(5000);
                self.record_event(DiagnosticCode::StorageWriteFailed, now_ms);
                self.render(now_ms);
                return;
            }
            if latest {
                self.latest_capture = None;
                if self.ui_screen == UiScreen::S5OfflineBuffered {
                    self.show_scan_answer(&answer, false);
                    self.hold_result(SCAN_RESULT_MS, now_ms);
                    self.render(now_ms);
                }
            }
        }
        if !self.wifi.is_connected()
            || self.radio_disabled
            || self.state.operational != OperationalState::Paired
            || self.ring.count() == 0
            || !self.device_may_send_flush_traffic(now_ms)
        {
            return;
        }
        let record = self.ring.peek_batch(1)[0];
        if self
            .client
            .start_scan(&record, &self.boot_id, ring_scan_age_ms(&record, now_ms))
        {
            self.uploading = Some(c_str_from_fixed(&record.client_scan_id));
            if self.upload_progress_at.is_none() {
                self.render(now_ms);
            }
        } else {
            self.storage_retry_after_ms = now_ms.saturating_add(1000);
        }
    }

    fn flush_offline_batch(&mut self, now_ms: u64) {
        if !self.wifi_online
            || self.ring.count() == 0
            || self.state.operational != OperationalState::Paired
        {
            return;
        }
        if !self.device_may_send_flush_traffic(now_ms) {
            return;
        }
        let batch = self.ring.peek_batch(20);
        if batch.is_empty() {
            return;
        }
        let mut parsed = crate::protocol_json::ParsedDeviceScanResponse::default();
        let res = self
            .client
            .flush_batch(&batch, &self.boot_id, now_ms, &mut parsed);
        if res.http_status == 401 {
            self.handle_device_auth_401(&res.body, now_ms, Op::Flush);
            return;
        }
        if http_failure_is_retryable(res.http_status, res.transport_ok) {
            let out = Self::outcome_from_http(&res);
            let ra = Self::retry_after_for_outcome(out, &res);
            self.apply_retry_outcome(Op::Flush, out, ra, now_ms);
            return;
        }
        if res.http_status < 200 || res.http_status >= 300 {
            self.apply_retry_outcome(Op::Flush, Outcome::Reachable4xx, None, now_ms);
            return;
        }
        let mut items = Vec::new();
        if !parse_device_scan_batch_response_json(res.http_status, &res.body, &mut items) {
            self.apply_retry_outcome(Op::Flush, Outcome::Reachable4xx, None, now_ms);
            return;
        }
        self.apply_retry_outcome(Op::Flush, Outcome::Ok, None, now_ms);
        let announce_sent = self.offline_notice_pending
            && matches!(
                self.ui_screen,
                UiScreen::S2Idle | UiScreen::S5OfflineBuffered
            );
        let mut acknowledged = false;
        for item in items {
            if scan_delivery_status_should_ack(&item.status) {
                if self.ring.acknowledge(&item.id) {
                    acknowledged = true;
                } else {
                    self.storage_retry_after_ms = now_ms.saturating_add(5_000);
                    break;
                }
            }
        }
        if announce_sent && acknowledged && self.ring.count() == 0 {
            self.offline_notice_pending = false;
            self.ui_screen = UiScreen::S8OfflineSent;
            self.hold_result(TRANSIENT_SCAN_MS, now_ms);
            self.render(now_ms);
        }
    }

    fn maybe_heartbeat(&mut self, now_ms: u64) {
        if self.radio_disabled || self.uploading.is_some() {
            return;
        }
        if self.state.operational != OperationalState::Paired || self.config.device_token.is_empty()
        {
            return;
        }
        if now_ms - self.last_heartbeat_ms < HEARTBEAT_INTERVAL_MS {
            return;
        }
        if !self.device_may_send_heartbeat_traffic(now_ms) {
            return;
        }
        self.last_heartbeat_ms = now_ms;
        let ps = self.power.read();
        let battery = ps.battery_pct.unwrap_or(-1);
        let diagnostics = if self.diagnostics_refused {
            Vec::new()
        } else {
            self.diagnostics.pending()
        };
        let uptime_s = self.uptime_s(now_ms);
        self.boot_log.update(|r| r.uptime_s = uptime_s);
        let boots = self.boot_log.records().to_vec();
        self.client.attach_boot_records(&boots);
        let mut hb = crate::protocol_json::HeartbeatParsed::default();
        let res = self.client.send_heartbeat(
            &self.hub_version,
            &self.boot_id,
            ((now_ms - self.boot_ms) / 1000) as u32,
            self.ring.count(),
            battery,
            ps.charging,
            &diagnostics,
            &mut hb,
        );
        self.wifi_online = res.transport_ok;
        if res.http_status == 401 {
            self.handle_device_auth_401(&res.body, now_ms, Op::Heartbeat);
            return;
        }
        if http_failure_is_retryable(res.http_status, res.transport_ok) {
            let out = Self::outcome_from_http(&res);
            let ra = Self::retry_after_for_outcome(out, &res);
            self.apply_retry_outcome(Op::Heartbeat, out, ra, now_ms);
            return;
        }
        if res.transport_ok && (200..300).contains(&res.http_status) {
            self.apply_retry_outcome(Op::Heartbeat, Outcome::Ok, None, now_ms);
        } else {
            self.diagnostics_refused |= res.http_status == 400 && !diagnostics.is_empty();
            self.apply_retry_outcome(Op::Heartbeat, Outcome::Reachable4xx, None, now_ms);
            return;
        }
        if hb.parse_ok && hb.telemetry_accepted {
            let ids: Vec<String> = boots.iter().map(|r| r.boot_id.clone()).collect();
            self.boot_log.acknowledge(&ids);
        }
        if hb.parse_ok && hb.diagnostics_accepted {
            let acked: Vec<String> = diagnostics.iter().map(|event| event.id.clone()).collect();
            self.diagnostics.acknowledge(&acked);
            self.diagnostics.persist(self.nvs, now_ms);
        }
        if hb.parse_ok && hb.config.config_version > self.config.config_version {
            self.apply_hub_config(&hb.config);
            self.nvs.save(&self.config);
        }
        if let Some(token) = &hb.rotated_device_token {
            if !token.is_empty() {
                self.config.device_token = token.clone();
                self.client.set_device_token(&self.config.device_token);
                self.nvs.save(&self.config);
            } else {
                self.rotate_device_token(now_ms);
            }
        }
    }

    /// Asks the server for a fresh device token after `rotateToken: true`. The old token stays
    /// in use unless the new one is saved first, so a failed save or request just retries on the
    /// next heartbeat (the server keeps asking).
    fn rotate_device_token(&mut self, now_ms: u64) {
        let res = self.client.rotate_token();
        if res.http_status == 401 {
            self.handle_device_auth_401(&res.body, now_ms, Op::Heartbeat);
            return;
        }
        let Some(token) =
            crate::protocol_json::parse_rotate_token_response_json(res.http_status, &res.body)
        else {
            return;
        };
        let mut rotated = self.config.clone();
        rotated.device_token = token;
        if self.nvs.save(&rotated) {
            self.config = rotated;
            self.client.set_device_token(&self.config.device_token);
        }
    }

    fn count_fault(&mut self, code: DiagnosticCode) {
        self.boot_log.update(|r| match code {
            DiagnosticCode::ScannerI2c => r.counters.scanner_i2c_errors += 1,
            DiagnosticCode::PowerI2c => r.counters.power_i2c_errors += 1,
            DiagnosticCode::ImuRead => r.counters.imu_errors += 1,
            _ => {}
        });
    }

    fn count_wifi_reconnect(&mut self) {
        let up = self.wifi.is_connected();
        if up && !self.station_was_up && self.station_seen_up {
            self.boot_log.update(|r| r.counters.wifi_reconnects += 1);
        }
        self.station_was_up = up;
        self.station_seen_up |= up;
    }

    pub fn tick(&mut self, now_ms: u64) {
        self.last_tick_ms = now_ms;
        let fault_mask = self.fault_signals.take();
        if fault_mask != 0 {
            for code in DiagnosticCode::ALL {
                if fault_mask & (1u32 << code as u8) != 0 {
                    self.count_fault(code);
                    self.record_event(code, now_ms);
                }
            }
        }
        self.diagnostics.persist(self.nvs, now_ms);
        let uptime_s = self.uptime_s(now_ms);
        self.boot_log.persist(self.nvs, now_ms, uptime_s, false);
        if self.portal_active {
            self.portal.loop_portal();
            let mut submission = CaptivePortalSubmission::default();
            if self.portal.take_submission(&mut submission) {
                self.handle_portal_submission(&submission, now_ms);
            }
        }

        self.wifi.tick();
        self.sync_wifi_online_from_station();
        self.count_wifi_reconnect();

        let ps = self.power.read();
        if ps.vbus_present != self.last_vbus {
            self.state.on_vbus_transition(ps.vbus_present, now_ms);
            self.last_vbus = ps.vbus_present;
            // The trigger-only Atom reports fixed USB power, not a charging dock.
            if !self.trigger_only || ps.battery_pct.is_some() {
                self.ui_screen = UiScreen::S6DockReminder;
                self.transient_until_ms = now_ms + DOCK_BANNER_MS;
                self.play(if ps.vbus_present {
                    AudioCue::DockTick
                } else {
                    AudioCue::OffDockChirp
                });
                self.render(now_ms);
            }
        }
        self.moving = self.motion.is_moving(now_ms);
        self.apply_continuous_mode();

        let mut scan_lines = Vec::new();
        self.scanner.poll(now_ms, &mut scan_lines);
        for line in scan_lines {
            let manual = self.manual_retrigger_pending;
            self.manual_retrigger_pending = false;
            self.on_barcode_line(&line.barcode, manual, now_ms);
        }

        if let Some(chime) = self.state.tick_inactivity_revert(now_ms) {
            if chime == ModeChime::ModeRevert {
                self.play(AudioCue::ModeRevertChime);
            }
            self.ui_screen = UiScreen::S2Idle;
            self.render(now_ms);
        }

        // Both sides of the flush, so a queue that empties at once still shows what it held.
        self.trace_waiting();
        if self.client.background_scans() {
            self.drive_upload(now_ms);
        } else {
            self.flush_offline_batch(now_ms);
        }
        self.trace_waiting();
        // Poll first so a result already available at the deadline wins. If submission
        // failed or the link disappeared, show the waiting scan immediately.
        if self
            .upload_progress_at
            .is_some_and(|at| now_ms >= at || self.uploading.is_none() || !self.wifi.is_connected())
        {
            self.render(now_ms);
        }
        self.maybe_heartbeat(now_ms);

        if now_ms >= self.transient_until_ms {
            self.render(now_ms);
        }
    }
}
