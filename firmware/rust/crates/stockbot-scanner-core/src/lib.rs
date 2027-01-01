//! Host-portable scanner core logic (barcode filter, text normalization).
#![forbid(unsafe_code)]

pub mod amp_gate;
mod barcode;
pub mod battery;
pub mod bmi270;
pub mod brownout_log;
mod button_hold_tracker;
pub mod buttons;
mod captive_portal;
pub mod connection_reuse;
mod device_hal;
pub mod diagnostics;
mod display_model;
pub mod es8311;
pub mod fw_target;
mod hid_keycode;
pub mod i2c;
pub mod m5pm1;
pub mod motion;
mod nvs_config;
mod ota_controller;
mod ota_manifest;
mod ota_semver;
pub mod power_trial;
mod protocol_json;
pub mod reader_supply;
mod retry_policy;
mod ring_buffer;
pub mod ring_file;
pub mod scan_load;
mod scanner_controller;
mod scanner_ports;
mod scanner_state;
pub mod screen;
mod setup_network;
pub mod slot_queue;
pub mod storage_policy;
pub mod telemetry;
mod text;
pub mod tone;
mod transport;
pub mod u120;
pub mod u173;
pub mod usb_hid;

pub use device_hal::{ota_nvs_keys, OtaSlot, OtaSlotsHal};
pub use ota_controller::{
    DeviceOtaError, OtaController, OtaHeartbeatFields, OtaTickContext, UpdateOffer,
    CHECKIN_DEADLINE_MS, DOWNLOAD_FAILED_BACKOFF_MS, INSTALL_WINDOW_IDLE_MS, MAX_RANGE_RETRIES,
    MIN_BATTERY_PCT_STICKS3, MIN_WIFI_RSSI_DBM,
};
pub use ota_manifest::{
    canonical_bytes, check_size_fits_partition, check_target, decode_public_key_b64,
    parse_canonical, validate_fields, verify_canonical, verify_fields, verify_pre_download, Fields,
    ManifestError, OtaErrorCode, TrustedKeyTable, MAX_MANIFEST_SIZE, PARTITION_SIZE_BYTES,
};
pub use ota_semver::{validate_semver2, versions_differ};

pub use barcode::{
    accept_with_duplicate_cooldown, classify_barcode, is_pairing_code, looks_like_pairing_code,
    pairing_check_character, BarcodeKind, Direction, DuplicateCooldownState, OperationalState,
    RESCAN_COOLDOWN_MS,
};
pub use button_hold_tracker::{ButtonHoldTracker, ModeButtonHoldPhase, ModeButtonReleaseAction};
pub use captive_portal::{
    build_dns_answer, decode_setup_form, html_escape, parse_setup_form, render_setup_page,
    render_setup_saved_page, validate_setup_form, SetupFormError, SetupFormValues,
    DEFAULT_SERVER_URL, MAX_PAIRING_CODE_BYTES, MAX_SERVER_URL_BYTES, MAX_SETUP_FORM_BYTES,
    MAX_WIFI_NAME_BYTES, MAX_WIFI_PASSWORD_BYTES, MIN_WIFI_PASSWORD_BYTES, PORTAL_IPV4,
};
pub use display_model::{
    apply_display_band_colors, build_display_model, display_utf8_char_count,
    format_band2_barcode_keep_end, format_revert_countdown, render_display_bands, rgb565_from_hex,
    wrap_product_name_two_lines, wrap_product_name_two_lines_default, AudioCue, DisplayBands,
    DisplayModelInput, ScanResultView, ScanStatusKind, UiScreen, BAND2_CHARS_PER_LINE,
    BAND3_CHARS_PER_LINE, ELLIPSIS, SCANNER_SETUP_AP_PREFIX,
};
pub use hid_keycode::{HidKeycodeDecoder, HID_KEY_BACKSPACE, HID_KEY_ENTER};
pub use nvs_config::NvsConfig;
pub use protocol_json::{
    api_error_is_device_revoked, build_batch_scans_request_json, build_heartbeat_request_json,
    build_heartbeat_request_json_with_diagnostics, build_pair_complete_request_json,
    build_single_scan_request_json, classify_device_auth_401, http_failure_is_retryable,
    pairing_complete_failure_is_client_rejected, pairing_complete_failure_is_expired,
    pairing_complete_failure_is_rate_limited, parse_api_error_code,
    parse_device_scan_batch_response_json, parse_device_scan_response_json,
    parse_heartbeat_response_json, parse_pair_complete_response_json,
    parse_rotate_token_response_json, parse_setup_qr_payload, with_boot_records,
    BatchScanResultItem, DeviceAuth401Kind, DeviceHubConfigParsed, HeartbeatParsed,
    PairCompleteParsed, ParsedDeviceScanResponse, SetupQrParsed,
};
pub use retry_policy::{
    envelope_ms, jittered_ms, may_send, on_outcome, parse_retry_after_ms, Op, Outcome, Params,
    RetryState, SplitMix64, FLUSH, HEARTBEAT,
};
pub use ring_buffer::{
    c_str_from_fixed, crc32_ring_record, crc32_update, make_record, ring_scan_age_ms, sbr1,
    MemoryRingStorage, RingBuffer, RingEnqueueError, RingIoError, RingScanRecord, RingStorage,
    RING_CAPACITY,
};
pub use scanner_controller::ScannerController;
pub use scanner_ports::{
    CaptivePortalHal, CaptivePortalSubmission, ClockHal, DeviceClient, DisplayHal, FeedbackHal,
    FirmwareHttpHal, FirmwareOpenResult, HttpCallResult, NvsStore, PowerHal, PowerStatus, ScanLine,
    ScannerHal, WifiStationHal,
};
pub use scanner_state::{
    BacklightLevel, ButtonHoldGesture, CommitMode, ModeButtonResult, ModeChime, ScannerState,
    DOCK_SUPPRESS_MS,
};
pub use setup_network::{ap_suffix_from_mac_address, scanner_setup_ssid};
pub use text::{is_ascii_digit_product_barcode, normalize_scan, trim_ascii};
pub use transport::{transport_for_url, Transport};
