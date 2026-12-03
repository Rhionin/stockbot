-- Bounded, privacy-safe firmware diagnostics (#744).
CREATE TABLE IF NOT EXISTS device_diagnostics (
    household_id TEXT NOT NULL,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL,
    boot_id TEXT NOT NULL,
    code TEXT NOT NULL,
    uptime_s INTEGER NOT NULL CHECK (uptime_s >= 0),
    received_at TEXT NOT NULL,
    PRIMARY KEY (device_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_device_diagnostics_household_received
    ON device_diagnostics (household_id, received_at DESC);
