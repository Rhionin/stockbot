-- The scan queue and history filter by household and status and sort by
-- scanned_at. Without this index each read scanned every scan ever recorded.

CREATE INDEX scan_entries_household_status_scanned ON scan_entries (household_id, status, scanned_at);
