//! Device API client on `EspHttpConnection`. Scans and heartbeats share one open connection.

use stockbot_flash_storage::crumb;
use stockbot_scanner_core::brownout_log;
use std::time::Duration;

use esp_idf_svc::http::client::{Configuration, EspHttpConnection};
use esp_idf_svc::http::Method;
use esp_idf_svc::sys::EspError;
use stockbot_scanner_core::connection_reuse::send_reusing;
use stockbot_scanner_core::telemetry::BootRecord;
use stockbot_scanner_core::{
    build_batch_scans_request_json, build_pair_complete_request_json,
    build_single_scan_request_json, parse_device_scan_response_json, parse_heartbeat_response_json,
    parse_pair_complete_response_json, transport_for_url, DeviceClient, HeartbeatParsed,
    HttpCallResult, PairCompleteParsed, ParsedDeviceScanResponse, RingScanRecord, Transport,
};

const PAIR_COMPLETE_PATH: &str = "/api/devices/pair/complete";
const SCANS_PATH: &str = "/api/device/scans";
const HEARTBEAT_PATH: &str = "/api/device/heartbeat";
const ROTATE_TOKEN_PATH: &str = "/api/device/token/rotate";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_RESPONSE_BYTES: usize = 16 * 1024;

#[derive(Default)]
pub struct EspDeviceClient {
    server_url: String,
    device_token: String,
    boot_records: Vec<BootRecord>,
    connection: Option<EspHttpConnection>,
    worker: Option<std::sync::mpsc::SyncSender<Request>>,
    pending: Option<std::sync::mpsc::Receiver<HttpCallResult>>,
}

struct Request {
    server: String,
    token: String,
    path: &'static str,
    bearer: bool,
    body: String,
    reply: std::sync::mpsc::SyncSender<HttpCallResult>,
}

impl EspDeviceClient {
    pub fn new() -> Self {
        #[cfg(bench_ca)]
        trust_bench_ca();
        let mut client = Self::default();
        if crate::MATRIX || cfg!(feature = "atoms3lite_u173_bench") {
            let (tx, rx) = std::sync::mpsc::sync_channel::<Request>(1);
            // Construct the ESP connection on its owner thread. No HAL handles cross threads.
            std::thread::Builder::new().name("scan-http".into()).stack_size(16384)
                .spawn(move || {
                    let mut transport = Self::default();
                    while let Ok(req) = rx.recv() {
                        if transport.server_url != req.server || transport.device_token != req.token {
                            transport.connection = None;
                        }
                        transport.server_url = req.server;
                        transport.device_token = req.token;
                        let result = transport.exchange_json(req.path, req.bearer, &req.body);
                        let _ = req.reply.send(result);
                    }
                }).expect("HTTP worker");
            client.worker = Some(tx);
        }
        client
    }

    fn submit(&self, path: &'static str, bearer: bool, body: String)
        -> Option<std::sync::mpsc::Receiver<HttpCallResult>> {
        let (reply, rx) = std::sync::mpsc::sync_channel(1);
        self.worker.as_ref()?.try_send(Request {
            server: self.server_url.clone(), token: self.device_token.clone(),
            path, bearer, body, reply,
        }).ok()?;
        Some(rx)
    }

    /// Posts a JSON body. Pairing is the only call without the bearer token.
    fn post_json(&mut self, path: &'static str, bearer: bool, body: &str) -> HttpCallResult {
        if self.worker.is_some() {
            return self.submit(path, bearer, body.to_owned())
                .and_then(|response| response.recv().ok()).unwrap_or_default();
        }
        self.exchange_json(path, bearer, body)
    }

    fn exchange_json(&mut self, path: &str, bearer: bool, body: &str) -> HttpCallResult {
        let url = format!("{}{}", self.server_url.trim_end_matches('/'), path);
        let Some(transport) = transport_for_url(&url) else {
            log::warn!("http: server URL must start with https:// or http://; request skipped");
            return HttpCallResult::default();
        };
        #[allow(unused_mut)]
        let mut configuration = Configuration {
            timeout: Some(REQUEST_TIMEOUT),
            crt_bundle_attach: match transport {
                Transport::VerifiedTls => Some(esp_idf_svc::sys::esp_crt_bundle_attach),
                Transport::PlainHttp => None,
            },
            ..Default::default()
        };
        #[cfg(bench_ca)]
        if transport == Transport::VerifiedTls {
            configuration.crt_bundle_attach = None;
            configuration.use_global_ca_store = true;
        }
        let authorization = format!("Bearer {}", self.device_token);
        // Repeating these two is harmless: the server ignores a scan id it already has. Pairing and
        // token rotation are not repeatable, and a kept connection would also carry the token over.
        let keep = path == SCANS_PATH || path == HEARTBEAT_PATH;
        crumb::set(brownout_log::REQUEST, true);
        let sent = send_reusing(
            &mut self.connection,
            keep,
            || {
                log::info!("http: new connection");
                crumb::set(brownout_log::NEW_CONNECTION, true);
                EspHttpConnection::new(&configuration)
            },
            |connection| exchange(connection, &url, body, bearer.then_some(&authorization)),
        );
        crumb::set(brownout_log::REQUEST | brownout_log::NEW_CONNECTION, false);
        match sent {
            Ok(result) => result,
            Err(err) => {
                log::warn!("http: request to {path} failed: {err}");
                HttpCallResult::default()
            }
        }
    }
}

#[cfg(bench_ca)]
fn trust_bench_ca() {
    static PEM: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/bench_ca.pem"));
    match stockbot_flash_storage::set_global_ca_store(PEM) {
        Ok(()) => log::warn!("tls: bench build, only the bench certificate is trusted"),
        Err(err) => log::error!("tls: bench certificate rejected: {err}"),
    }
}

fn exchange(
    connection: &mut EspHttpConnection,
    url: &str,
    body: &str,
    authorization: Option<&String>,
) -> Result<HttpCallResult, EspError> {
    let content_length = body.len().to_string();
    let mut headers = vec![
        ("Content-Type", "application/json"),
        ("Content-Length", content_length.as_str()),
    ];
    if let Some(value) = authorization {
        headers.push(("Authorization", value.as_str()));
    }
    connection.initiate_request(Method::Post, url, &headers)?;
    connection.write_all(body.as_bytes())?;
    connection.initiate_response()?;

    let http_status = i32::from(connection.status());
    let retry_after = connection.header("Retry-After").map(str::to_owned);
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 512];
    while bytes.len() < MAX_RESPONSE_BYTES {
        let read = connection.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..read]);
    }
    bytes.truncate(MAX_RESPONSE_BYTES);
    Ok(HttpCallResult {
        transport_ok: true,
        http_status,
        body: String::from_utf8_lossy(&bytes).into_owned(),
        retry_after,
    })
}

impl DeviceClient for EspDeviceClient {
    fn background_scans(&self) -> bool { self.worker.is_some() }

    fn start_scan(&mut self, record: &RingScanRecord, boot: &str, age: u32) -> bool {
        if self.pending.is_some() { return false; }
        let body = build_single_scan_request_json(record, boot, age.into(), record.scanned_ms == 0);
        self.pending = self.submit(SCANS_PATH, true, body);
        self.pending.is_some()
    }

    fn poll_scan(&mut self) -> Option<(HttpCallResult, ParsedDeviceScanResponse)> {
        use std::sync::mpsc::TryRecvError;
        let res = match self.pending.as_ref()?.try_recv() {
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => HttpCallResult::default(),
            Ok(res) => res,
        };
        self.pending = None;
        let mut out = ParsedDeviceScanResponse::default();
        parse_device_scan_response_json(res.http_status, &res.body, &mut out);
        Some((res, out))
    }

    fn set_server_url(&mut self, url: &str) {
        #[cfg(atom_direct)]
        let url = { let _ = url; env!("STOCKBOT_ATOM_DIRECT_URL") };
        self.server_url = url.to_owned();
        self.connection = None;
    }

    fn set_device_token(&mut self, token: &str) {
        self.device_token = token.to_owned();
    }

    fn complete_pairing(
        &mut self,
        code: &str,
        label: &str,
        hub_version: &str,
        boot_id: &str,
        out: &mut PairCompleteParsed,
    ) -> HttpCallResult {
        let body = build_pair_complete_request_json(code, label, hub_version, boot_id);
        let result = self.post_json(PAIR_COMPLETE_PATH, false, &body);
        *out = PairCompleteParsed::default();
        if result.transport_ok {
            parse_pair_complete_response_json(result.http_status, &result.body, out);
        }
        result
    }

    fn send_scan(
        &mut self,
        record: &RingScanRecord,
        boot_id: &str,
        age_ms: u32,
        time_approx: bool,
        out: &mut ParsedDeviceScanResponse,
    ) -> HttpCallResult {
        let body = build_single_scan_request_json(record, boot_id, u64::from(age_ms), time_approx);
        let result = self.post_json(SCANS_PATH, true, &body);
        *out = ParsedDeviceScanResponse::default();
        if result.transport_ok {
            parse_device_scan_response_json(result.http_status, &result.body, out);
        }
        result
    }

    fn flush_batch(
        &mut self,
        batch: &[RingScanRecord],
        boot_id: &str,
        now_ms: u64,
        last_out: &mut ParsedDeviceScanResponse,
    ) -> HttpCallResult {
        let body = build_batch_scans_request_json(batch, boot_id, now_ms);
        let result = self.post_json(SCANS_PATH, true, &body);
        // The controller reads the per-scan results straight from the response body.
        *last_out = ParsedDeviceScanResponse::default();
        result
    }

    #[allow(clippy::too_many_arguments)]
    fn send_heartbeat(
        &mut self,
        hub_version: &str,
        boot_id: &str,
        uptime_s: u32,
        queued: usize,
        battery_pct: i32,
        charging: bool,
        diagnostics: &[stockbot_scanner_core::diagnostics::DiagnosticEvent],
        out: &mut HeartbeatParsed,
    ) -> HttpCallResult {
        // No time source yet (SNTP is not wired), so the clock is reported as not synced.
        let body = stockbot_scanner_core::build_heartbeat_request_json_with_diagnostics(
            hub_version,
            boot_id,
            uptime_s,
            queued,
            battery_pct,
            charging,
            false,
            diagnostics,
        );
        let body = stockbot_scanner_core::with_boot_records(body, &self.boot_records);
        let result = self.post_json(HEARTBEAT_PATH, true, &body);
        *out = HeartbeatParsed::default();
        if result.transport_ok {
            parse_heartbeat_response_json(result.http_status, &result.body, out);
        }
        result
    }

    fn attach_boot_records(&mut self, records: &[BootRecord]) {
        self.boot_records = records.to_vec();
    }

    fn rotate_token(&mut self) -> HttpCallResult {
        // The server reads no body; `exchange` sends `Content-Length: 0` for the empty string.
        self.post_json(ROTATE_TOKEN_PATH, true, "")
    }
}
