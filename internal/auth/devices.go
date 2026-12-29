package auth

import (
	"context"
	"database/sql"
	"strings"
	"sync"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
)

type presence struct {
	mu     sync.Mutex
	seen   map[string]time.Time
	dbAt   map[string]time.Time
	wasOn  map[string]bool
	queued map[string]int
	house  map[string]string
}

type contact struct {
	write      bool
	cameOnline bool
}

func newPresence() *presence {
	return &presence{
		seen:   map[string]time.Time{},
		dbAt:   map[string]time.Time{},
		wasOn:  map[string]bool{},
		queued: map[string]int{},
		house:  map[string]string{},
	}
}

func (p *presence) touch(id string, now time.Time) (write bool) {
	return p.note(id, "", now).write
}

func (p *presence) note(id, household string, now time.Time) contact {
	if p == nil || id == "" {
		return contact{}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	prev := p.wasOn[id]
	p.seen[id] = now
	p.wasOn[id] = true
	if household != "" {
		p.house[id] = household
	}
	last := p.dbAt[id]
	write := !prev || last.IsZero() || now.Sub(last) >= presenceSave
	if write {
		p.dbAt[id] = now
	}
	return contact{write: write, cameOnline: !prev}
}

func (p *presence) markOffline(id string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	p.wasOn[id] = false
	p.mu.Unlock()
}

func (p *presence) last(id string) (time.Time, bool) {
	if p == nil {
		return time.Time{}, false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	t, ok := p.seen[id]
	return t, ok
}

func (p *presence) setQueued(id string, n int) {
	if p == nil {
		return
	}
	p.mu.Lock()
	p.queued[id] = n
	p.mu.Unlock()
}

func (p *presence) queue(id string) (int, bool) {
	if p == nil {
		return 0, false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	n, ok := p.queued[id]
	return n, ok
}

func (p *presence) household(id string) string {
	if p == nil {
		return ""
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.house[id]
}

// dueOffline flips hubs whose last contact is at least window old.
func (p *presence) dueOffline(now time.Time, window time.Duration) []string {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []string
	for id, on := range p.wasOn {
		if !on {
			continue
		}
		seen, ok := p.seen[id]
		if !ok || now.Sub(seen) < window {
			continue
		}
		p.wasOn[id] = false
		out = append(out, id)
	}
	return out
}

// DeviceKind is what a paired device is.
type DeviceKind string

const (
	DeviceKindPiHub   DeviceKind = "pi_hub"
	DeviceKindBoxHub  DeviceKind = "box_hub"
	DeviceKindDirect  DeviceKind = "direct"
	DeviceKindScanner DeviceKind = "esp32_scanner"
)

// PairingCode is a new code a hub can type.
type PairingCode struct {
	Code         string `json:"code"`
	QRPayload    string `json:"qrPayload"`
	ExpiresAt    string `json:"expiresAt"`
	PairingID    string `json:"pairingId"`
	BarcodeValue string `json:"barcodeValue"`
	QRValue      string `json:"qrValue"`
}

// PairingStatus is the poll payload.
type PairingStatus struct {
	PairingID string  `json:"pairingId"`
	Status    string  `json:"status" tstype:"'pending' | 'complete' | 'expired'"`
	ExpiresAt string  `json:"expiresAt"`
	DeviceID  *string `json:"deviceId,omitempty"`
}

// DeviceView is one paired device.
type DeviceView struct {
	ID                      string             `json:"id"`
	Label                   string             `json:"label"`
	Name                    string             `json:"name,omitempty"`
	CreatedAt               string             `json:"createdAt"`
	LastSeenAt              *string            `json:"lastSeenAt"`
	RevokedAt               *string            `json:"revokedAt"`
	Kind                    string             `json:"kind" tstype:"DeviceKind"`
	Online                  bool               `json:"online"`
	Queued                  *int               `json:"queued,omitempty"`
	QueuedScans             *int               `json:"queuedScans,omitempty"`
	DroppedTotal            int                `json:"droppedTotal"`
	DroppedCount            int                `json:"droppedCount"`
	Version                 string             `json:"version,omitempty"`
	DefaultDirection        string             `json:"defaultDirection" tstype:"'stock_in' | 'stock_out'"`
	InactivityRevertSeconds int                `json:"inactivityRevertSeconds"`
	CommitMode              string             `json:"commitMode" tstype:"'queue' | 'immediate'"`
	BatteryPct              *int               `json:"batteryPct,omitempty"`
	Charging                *bool              `json:"charging,omitempty"`
	Diagnostics             []DeviceDiagnostic `json:"diagnostics,omitempty"`
}

// DeviceDiagnostic is a bounded, privacy-safe firmware event.
type DeviceDiagnostic struct {
	ID         string `json:"id"`
	BootID     string `json:"bootId"`
	Code       string `json:"code"`
	UptimeS    int    `json:"uptimeS"`
	ReceivedAt string `json:"receivedAt"`
}

type DeviceDiagnosticInput struct {
	ID      string `json:"id"`
	BootID  string `json:"bootId"`
	Code    string `json:"code"`
	UptimeS int    `json:"uptimeS"`
}

// PairedDevice is the one-time token from pairing complete.
type PairedDevice struct {
	DeviceID    string
	HouseholdID string
	Label       string
	Token       string
	Hub         bool
}

// RotatedToken is the one-time replacement bearer. GraceUntil is when the
// previous token stops working if the new one is never used.
type RotatedToken struct {
	Token      string
	GraceUntil string
}

// ScanInput is one device scan.
type ScanInput struct {
	ID               string
	Barcode          string
	Direction        string
	UnitCount        int
	Heartbeat        bool
	HasBarcode       bool
	HasScannedAt     bool
	ScannedAt        time.Time
	ScannedAtInvalid bool
	AgeMs            *int64
	BootID           string
}

// ScanResult is one item outcome.
type ScanResult struct {
	ID          string  `json:"id"`
	Status      string  `json:"status" tstype:"'created' | 'duplicate' | 'conflict' | 'rejected'"`
	Code        string  `json:"code,omitempty" tstype:"'validation'"`
	Cursor      string  `json:"cursor,omitempty"`
	ScanID      string  `json:"scanId,omitempty"`
	Message     string  `json:"-"`
	ScanStatus  string  `json:"scanStatus,omitempty" tstype:"'queued' | 'committed' | 'flagged'"`
	Known       *bool   `json:"known,omitempty"`
	ProductName *string `json:"productName,omitempty"`
	Barcode     string  `json:"barcode,omitempty"`
	Direction   string  `json:"direction,omitempty" tstype:"ScanDirection"`
	QueuedCount *int    `json:"queuedCount,omitempty"`
	OnHand      *int    `json:"onHand,omitempty"`
	Delta       *int    `json:"delta,omitempty"`
	Backfilled  *bool   `json:"backfilled,omitempty"`
}

// Heartbeat is one hub check-in.
type Heartbeat struct {
	Version     string
	BootID      string
	UptimeS     int
	Queued      int
	Dropped     int
	ClockSynced bool
	Rollback    bool
	BatteryPct  *int
	Charging    *bool
}

// ReceiveDeviceDiagnostics stores bounded event codes only; scan data and secrets are never accepted.
func (s *Service) ReceiveDeviceDiagnostics(ctx context.Context, p Principal, events []DeviceDiagnosticInput) error {
	if len(events) > 4 {
		return validation()
	}
	allowed := map[string]bool{
		"reset_power_on": true, "reset_external": true, "reset_software": true, "reset_panic": true,
		"reset_interrupt_watchdog": true, "reset_task_watchdog": true, "reset_watchdog": true,
		"reset_deep_sleep": true, "reset_brownout": true, "reset_unknown": true, "reset_sdio": true,
		"reset_usb": true, "reset_jtag": true, "reset_efuse": true, "reset_power_glitch": true,
		"reset_cpu_lockup": true, "scanner_i2c": true, "power_i2c": true, "display_init": true,
		"display_transfer": true, "speaker_init": true, "speaker_transfer": true, "imu_init": true,
		"imu_read": true, "storage_formatted_blank": true, "storage_formatted_foreign": true,
		"storage_mount_refused": true, "storage_write_failed": true, "scan_refused": true,
	}
	for _, e := range events {
		if e.ID == "" || len(e.ID) > 96 || e.BootID == "" || len(e.BootID) > 48 ||
			e.UptimeS < 0 || !allowed[e.Code] || !safeDiagnosticID(e.ID) || !safeDiagnosticID(e.BootID) {
			return validation()
		}
	}
	if len(events) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return AsError(err)
	}
	defer tx.Rollback()
	added := false
	for _, e := range events {
		res, err := tx.ExecContext(ctx, `INSERT INTO device_diagnostics(household_id,device_id,event_id,boot_id,code,uptime_s,received_at)
			VALUES(?,?,?,?,?,?,?) ON CONFLICT(device_id,event_id) DO NOTHING`,
			p.HouseholdID, p.DeviceID, e.ID, e.BootID, e.Code, e.UptimeS, stamp(s.clock()))
		if err != nil {
			return AsError(err)
		}
		n, _ := res.RowsAffected()
		added = added || n > 0
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM device_diagnostics WHERE device_id=? AND household_id=? AND event_id NOT IN
		(SELECT event_id FROM device_diagnostics WHERE device_id=? AND household_id=? ORDER BY received_at DESC, rowid DESC LIMIT 100)`, p.DeviceID, p.HouseholdID, p.DeviceID, p.HouseholdID); err != nil {
		return AsError(err)
	}
	if added {
		if err := changes.Bump(ctx, tx, p.HouseholdID, changes.ScopeDevices); err != nil {
			return AsError(err)
		}
	}
	if err := tx.Commit(); err != nil {
		return AsError(err)
	}
	if added && s.hints != nil {
		s.hints.PublishHint(p.HouseholdID, "devices")
	}
	return nil
}

func safeDiagnosticID(value string) bool {
	for i := 0; i < len(value); i++ {
		b := value[i]
		if !(b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || b >= '0' && b <= '9' || b == '-' || b == '_') {
			return false
		}
	}
	return true
}

func (s *Service) StartPairing(ctx context.Context, userID, householdID string) (PairingCode, error) {
	if _, _, ok, err := s.membershipRole(ctx, s.db, userID, householdID); err != nil || !ok {
		if err != nil {
			return PairingCode{}, err
		}
		return PairingCode{}, notFound()
	}
	code, err := NewPairingCode()
	if err != nil {
		return PairingCode{}, AsError(err)
	}
	id := newID()
	exp := s.clock().Add(pairLife)
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO pairing_codes (id, household_id, code_hash, created_by, expires_at)
		VALUES (?, ?, ?, ?, ?)`,
		id, householdID, HashOpaque(code), userID, stamp(exp)); err != nil {
		return PairingCode{}, AsError(err)
	}
	return PairingCode{
		Code: code, QRPayload: code, ExpiresAt: stamp(exp), PairingID: id,
		BarcodeValue: code, QRValue: code,
	}, nil
}

func (s *Service) PairingStatus(ctx context.Context, userID, householdID, id string) (PairingStatus, error) {
	if _, _, ok, err := s.membershipRole(ctx, s.db, userID, householdID); err != nil || !ok {
		if err != nil {
			return PairingStatus{}, err
		}
		return PairingStatus{}, notFound()
	}
	var exp string
	var device sql.NullString
	err := s.db.QueryRowContext(ctx, `
		SELECT expires_at, completed_device_id FROM pairing_codes
		WHERE id = ? AND household_id = ?`, id, householdID).Scan(&exp, &device)
	if err != nil {
		return PairingStatus{}, notFound()
	}
	status := "pending"
	if device.Valid && device.String != "" {
		status = "complete"
	} else if at, ok := parseStamp(exp); ok && !s.clock().Before(at) {
		status = "expired"
	}
	out := PairingStatus{PairingID: id, Status: status, ExpiresAt: exp}
	if device.Valid && device.String != "" {
		out.DeviceID = &device.String
	}
	return out, nil
}

func (s *Service) CompletePairing(ctx context.Context, code, label, hubKind, hubVersion, bootID string) (PairedDevice, error) {
	norm, well, checkOK := NormalizePairingCode(code)
	if !well {
		return PairedDevice{}, validation()
	}
	if !checkOK {
		return PairedDevice{}, notFound()
	}
	row, found, err := pairingByHash(ctx, s.db, HashOpaque(norm))
	if err != nil {
		return PairedDevice{}, AsError(err)
	}
	if !found {
		return PairedDevice{}, notFound()
	}
	if row.Attempts >= maxAttempts {
		return PairedDevice{}, rateLimited(pairIPWindow)
	}
	expired := false
	if at, ok := parseStamp(row.ExpiresAt); ok && !s.clock().Before(at) {
		expired = true
	}
	if expired || row.DeviceID != "" {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE pairing_codes SET attempts = attempts + 1 WHERE id = ? AND household_id = ?`,
			row.ID, row.HouseholdID); err != nil {
			return PairedDevice{}, AsError(err)
		}
		return PairedDevice{}, notFound()
	}
	if strings.TrimSpace(label) == "" {
		label = "Scanner"
	}
	label, nerr := normalizeName(label, "label")
	if nerr != nil {
		return PairedDevice{}, nerr
	}
	kind := "pi_hub"
	hub := false
	if hubKind != "" {
		if hubKind != "pi_hub" && hubKind != "box_hub" && hubKind != "esp32_scanner" {
			return PairedDevice{}, validation()
		}
		kind = hubKind
		hub = true
	}
	token, err := NewDeviceToken()
	if err != nil {
		return PairedDevice{}, AsError(err)
	}
	now := s.clock()
	deviceID := newID()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return PairedDevice{}, AsError(err)
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `
		UPDATE pairing_codes SET completed_device_id = ?
		WHERE id = ? AND household_id = ? AND completed_device_id IS NULL`,
		deviceID, row.ID, row.HouseholdID)
	if err != nil {
		return PairedDevice{}, AsError(err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return PairedDevice{}, notFound()
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO devices (id, household_id, kind, label, created_at, hub_version, boot_id)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		deviceID, row.HouseholdID, kind, label, stamp(now), hubVersion, bootID); err != nil {
		return PairedDevice{}, AsError(err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO device_tokens (id, device_id, household_id, token_hash, prefix, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		newID(), deviceID, row.HouseholdID, HashOpaque(token), DevicePrefix(token), stamp(now)); err != nil {
		return PairedDevice{}, AsError(err)
	}
	if err := writeAudit(ctx, tx, row.HouseholdID, "device", deviceID, "device.paired", "device", deviceID, stamp(now)); err != nil {
		return PairedDevice{}, AsError(err)
	}
	if err := changes.Bump(ctx, tx, row.HouseholdID, changes.ScopeDevices); err != nil {
		return PairedDevice{}, AsError(err)
	}
	if err := tx.Commit(); err != nil {
		return PairedDevice{}, AsError(err)
	}
	if s.hints != nil {
		s.hints.PublishHint(row.HouseholdID, "devices")
	}
	return PairedDevice{DeviceID: deviceID, HouseholdID: row.HouseholdID, Label: label, Token: token, Hub: hub}, nil
}

// HouseholdName returns the display name for a household id.
func (s *Service) HouseholdName(ctx context.Context, householdID string) (string, error) {
	var name string
	err := s.db.QueryRowContext(ctx, `SELECT name FROM households WHERE id = ?`, householdID).Scan(&name)
	if err == sql.ErrNoRows {
		return "", notFound()
	}
	if err != nil {
		return "", AsError(err)
	}
	return name, nil
}

// deviceOnlineAt reports whether a non-revoked device is online at now using the same
// last_seen_at, in-memory presence, and direct-kind rules as ListDevices.
func (s *Service) deviceOnlineAt(now time.Time, deviceID, kind, seenDB string) bool {
	online := false
	if t, ok := s.presence.last(deviceID); ok {
		online = now.Sub(t) < onlineWindow
	} else if seenDB != "" {
		if at, ok := parseStamp(seenDB); ok {
			online = now.Sub(at) < onlineWindow
		}
	}
	if kind == "direct" {
		online = s.directScannerConnected()
	}
	return online
}

// HouseholdCaptureOnline reports whether any non-revoked hub or scanner in the
// household is online by the same rules as the devices list. The server's own
// direct scanner is not counted.
func (s *Service) HouseholdCaptureOnline(ctx context.Context, householdID string) bool {
	if s == nil || householdID == "" {
		return false
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, kind, COALESCE(last_seen_at, '') FROM devices
		WHERE household_id = ? AND kind <> 'direct' AND COALESCE(revoked_at, '') = ''`, householdID)
	if err != nil {
		return false
	}
	defer rows.Close()
	now := s.clock()
	for rows.Next() {
		var id, kind, seen string
		if err := rows.Scan(&id, &kind, &seen); err != nil {
			return false
		}
		if s.deviceOnlineAt(now, id, kind, seen) {
			return true
		}
	}
	return false
}

func (s *Service) ListDevices(ctx context.Context, userID, householdID string) ([]DeviceView, error) {
	if _, _, ok, err := s.membershipRole(ctx, s.db, userID, householdID); err != nil || !ok {
		if err != nil {
			return nil, err
		}
		return nil, notFound()
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, label, kind, created_at, COALESCE(last_seen_at, ''), COALESCE(revoked_at, ''),
		       COALESCE(hub_version, ''), queued, dropped_total,
		       default_direction, inactivity_revert_s, commit_mode, battery_pct, charging
		FROM devices WHERE household_id = ? ORDER BY created_at`, householdID)
	if err != nil {
		return nil, AsError(err)
	}
	defer rows.Close()
	now := s.clock()
	out := []DeviceView{}
	for rows.Next() {
		var d DeviceView
		var seen, revoked, version string
		var queued, dropped int
		var battery sql.NullInt64
		var charging sql.NullInt64
		if err := rows.Scan(&d.ID, &d.Label, &d.Kind, &d.CreatedAt, &seen, &revoked, &version, &queued, &dropped,
			&d.DefaultDirection, &d.InactivityRevertSeconds, &d.CommitMode, &battery, &charging); err != nil {
			return nil, AsError(err)
		}
		if !s.directScannerConnected() && d.Kind == string(DeviceKindDirect) {
			continue
		}
		if battery.Valid {
			v := int(battery.Int64)
			d.BatteryPct = &v
		}
		if charging.Valid {
			v := charging.Int64 != 0
			d.Charging = &v
		}
		d.Name = d.Label
		d.Version = version
		d.DroppedTotal = dropped
		d.DroppedCount = dropped
		d.RevokedAt = strPtr(revoked)
		if t, ok := s.presence.last(d.ID); ok {
			stamp := stamp(t)
			d.LastSeenAt = &stamp
		} else if seen != "" {
			d.LastSeenAt = &seen
		}
		d.Online = revoked == "" && s.deviceOnlineAt(now, d.ID, d.Kind, seen)
		if n, ok := s.presence.queue(d.ID); ok {
			queued = n
		}
		q := queued
		d.Queued = &q
		d.QueuedScans = &q
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, AsError(err)
	}
	if err := rows.Close(); err != nil {
		return nil, AsError(err)
	}
	diagRows, err := s.db.QueryContext(ctx, `SELECT device_id,event_id,boot_id,code,uptime_s,received_at FROM device_diagnostics WHERE household_id=? ORDER BY received_at DESC, rowid DESC`, householdID)
	if err != nil {
		return nil, AsError(err)
	}
	defer diagRows.Close()
	counts := map[string]int{}
	for diagRows.Next() {
		var deviceID string
		var d DeviceDiagnostic
		if err := diagRows.Scan(&deviceID, &d.ID, &d.BootID, &d.Code, &d.UptimeS, &d.ReceivedAt); err != nil {
			return nil, AsError(err)
		}
		if counts[deviceID] >= 5 {
			continue
		}
		for i := range out {
			if out[i].ID == deviceID {
				out[i].Diagnostics = append(out[i].Diagnostics, d)
				counts[deviceID]++
				break
			}
		}
	}
	return out, AsError(diagRows.Err())
}

func (s *Service) RenameDevice(ctx context.Context, userID, householdID, deviceID, label string) (DeviceView, error) {
	if err := s.mutableDevice(ctx, userID, householdID, deviceID, false); err != nil {
		return DeviceView{}, err
	}
	label, err := normalizeName(label, "label")
	if err != nil {
		return DeviceView{}, err
	}
	now := stamp(s.clock())
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return DeviceView{}, AsError(err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `
		UPDATE devices SET label = ? WHERE id = ? AND household_id = ?`, label, deviceID, householdID); err != nil {
		return DeviceView{}, AsError(err)
	}
	if err := writeAudit(ctx, tx, householdID, "account", userID, "device.renamed", "device", deviceID, now); err != nil {
		return DeviceView{}, AsError(err)
	}
	if err := changes.Bump(ctx, tx, householdID, changes.ScopeDevices); err != nil {
		return DeviceView{}, AsError(err)
	}
	if err := tx.Commit(); err != nil {
		return DeviceView{}, AsError(err)
	}
	if s.hints != nil {
		s.hints.PublishHint(householdID, "devices")
	}
	return s.oneDevice(ctx, userID, householdID, deviceID)
}

func (s *Service) RevokeDevice(ctx context.Context, userID, householdID, deviceID string) error {
	if err := s.mutableDevice(ctx, userID, householdID, deviceID, true); err != nil {
		return err
	}
	key, err := channelKey()
	if err != nil {
		return AsError(err)
	}
	now := stamp(s.clock())
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return AsError(err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `
		UPDATE devices SET revoked_at = ? WHERE id = ? AND household_id = ? AND revoked_at IS NULL`,
		now, deviceID, householdID); err != nil {
		return AsError(err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE households SET channel_key = ? WHERE id = ?`, key, householdID); err != nil {
		return AsError(err)
	}
	if err := writeAudit(ctx, tx, householdID, "account", userID, "device.revoked", "device", deviceID, now); err != nil {
		return AsError(err)
	}
	if err := changes.Bump(ctx, tx, householdID, changes.ScopeDevices); err != nil {
		return AsError(err)
	}
	if err := tx.Commit(); err != nil {
		return AsError(err)
	}
	if s.hints != nil {
		s.hints.PublishHint(householdID, "devices")
	}
	return nil
}

func (s *Service) mutableDevice(ctx context.Context, userID, householdID, deviceID string, ownerOnly bool) error {
	role, deleted, ok, err := s.membershipRole(ctx, s.db, userID, householdID)
	if err != nil || !ok || deleted != "" {
		if err != nil {
			return err
		}
		return notFound()
	}
	var kind, label string
	err = s.db.QueryRowContext(ctx, `
		SELECT kind, label FROM devices WHERE id = ? AND household_id = ?`, deviceID, householdID).Scan(&kind, &label)
	if err != nil {
		return notFound()
	}
	if kind == "direct" {
		return notFound()
	}
	if ownerOnly && role != "owner" {
		return fail(CodeForbiddenRole, SentenceForbidden)
	}
	return nil
}

func (s *Service) oneDevice(ctx context.Context, userID, householdID, deviceID string) (DeviceView, error) {
	list, err := s.ListDevices(ctx, userID, householdID)
	if err != nil {
		return DeviceView{}, err
	}
	for _, d := range list {
		if d.ID == deviceID {
			return d, nil
		}
	}
	return DeviceView{}, notFound()
}

// AuthenticateDevice resolves a device token. Unknown tokens are unauthorized.
// A revoked device is device_revoked.
func (s *Service) AuthenticateDevice(ctx context.Context, token string) (Principal, error) {
	if !strings.HasPrefix(token, "sbd_") {
		return Principal{}, unauthorized()
	}
	row, found, err := deviceByTokenHash(ctx, s.db, HashOpaque(token))
	if err != nil {
		return Principal{}, AsError(err)
	}
	if !found {
		return Principal{}, unauthorized()
	}
	gone, err := s.HouseholdGone(ctx, row.HouseholdID)
	if err != nil {
		return Principal{}, err
	}
	if gone {
		return Principal{}, unauthorized()
	}
	if row.RevokedAt != "" {
		return Principal{}, fail(CodeDeviceRevoked, SentenceDeviceRevoked)
	}
	now := s.clock()
	if row.SupersededAt != "" {
		until, ok := parseStamp(row.GraceUntil)
		if !ok || !now.Before(until) {
			return Principal{}, unauthorized()
		}
	} else {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE device_tokens SET grace_until = ?
			WHERE device_id = ? AND household_id = ? AND id != ? AND superseded_at IS NOT NULL`,
			stamp(now), row.DeviceID, row.HouseholdID, row.TokenID); err != nil {
			return Principal{}, AsError(err)
		}
	}
	return Principal{
		Kind:        "device",
		HouseholdID: row.HouseholdID,
		DeviceID:    row.DeviceID,
		SessionID:   row.TokenID,
	}, nil
}

func (s *Service) deviceTokenAge(ctx context.Context, householdID, tokenID string) (time.Time, error) {
	var created string
	err := s.db.QueryRowContext(ctx, `
		SELECT created_at FROM device_tokens WHERE household_id = ? AND id = ?`, householdID, tokenID).Scan(&created)
	if err != nil {
		return time.Time{}, AsError(err)
	}
	at, ok := parseStamp(created)
	if !ok {
		return time.Time{}, unauthorized()
	}
	return at, nil
}

// RotateDeviceToken issues a new token. The previous one stays valid for 24h
// or until this new token is used, whichever comes first.
func (s *Service) RotateDeviceToken(ctx context.Context, token string) (RotatedToken, error) {
	p, err := s.AuthenticateDevice(ctx, token)
	if err != nil {
		return RotatedToken{}, err
	}
	next, err := NewDeviceToken()
	if err != nil {
		return RotatedToken{}, AsError(err)
	}
	now := s.clock()
	grace := now.Add(tokenGrace)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return RotatedToken{}, AsError(err)
	}
	defer tx.Rollback()
	id := newID()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO device_tokens (id, device_id, household_id, token_hash, prefix, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		id, p.DeviceID, p.HouseholdID, HashOpaque(next), DevicePrefix(next), stamp(now)); err != nil {
		return RotatedToken{}, AsError(err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE device_tokens SET superseded_at = ?, grace_until = ?
		WHERE device_id = ? AND household_id = ? AND id != ? AND superseded_at IS NULL`,
		stamp(now), stamp(grace), p.DeviceID, p.HouseholdID, id); err != nil {
		return RotatedToken{}, AsError(err)
	}
	if err := writeAudit(ctx, tx, p.HouseholdID, "device", p.DeviceID, "device.token_rotated", "device", p.DeviceID, stamp(now)); err != nil {
		return RotatedToken{}, AsError(err)
	}
	if err := changes.Bump(ctx, tx, p.HouseholdID, changes.ScopeDevices); err != nil {
		return RotatedToken{}, AsError(err)
	}
	if err := tx.Commit(); err != nil {
		return RotatedToken{}, AsError(err)
	}
	return RotatedToken{Token: next, GraceUntil: stamp(grace)}, nil
}

// NoteContact records a heartbeat. rotate is true when the token is 30 days old.
func (s *Service) NoteContact(ctx context.Context, p Principal, version string, queued, dropped int) (bool, error) {
	return s.Heartbeat(ctx, p, Heartbeat{Version: version, Queued: queued, Dropped: dropped})
}

// Heartbeat records liveness. last_seen_at is written on a status flip or
// every 5 minutes. queued is the hub's unsent depth and is stored every time.
func (s *Service) Heartbeat(ctx context.Context, p Principal, beat Heartbeat) (bool, error) {
	now := s.clock()
	touch := s.presence.note(p.DeviceID, p.HouseholdID, now)
	s.presence.setQueued(p.DeviceID, beat.Queued)
	clockBit := 0
	if beat.ClockSynced {
		clockBit = 1
	}
	rollbackBit := 0
	if beat.Rollback {
		rollbackBit = 1
	}
	batterySQL := any(nil)
	if beat.BatteryPct != nil {
		if *beat.BatteryPct < 0 || *beat.BatteryPct > 100 {
			return false, validation()
		}
		batterySQL = *beat.BatteryPct
	}
	chargingSQL := any(nil)
	if beat.Charging != nil {
		if *beat.Charging {
			chargingSQL = 1
		} else {
			chargingSQL = 0
		}
	}
	if touch.write {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE devices SET last_seen_at = ?, hub_version = CASE WHEN ? != '' THEN ? ELSE hub_version END,
				boot_id = CASE WHEN ? != '' THEN ? ELSE boot_id END,
				uptime_s = ?, queued = ?, clock_synced = ?, rollback = ?,
				dropped_total = dropped_total + ?,
				battery_pct = CASE WHEN ? IS NULL THEN battery_pct ELSE ? END,
				charging = CASE WHEN ? IS NULL THEN charging ELSE ? END
			WHERE id = ? AND household_id = ?`,
			stamp(now), beat.Version, beat.Version, beat.BootID, beat.BootID, beat.UptimeS, beat.Queued,
			clockBit, rollbackBit, beat.Dropped,
			batterySQL, batterySQL, chargingSQL, chargingSQL,
			p.DeviceID, p.HouseholdID); err != nil {
			return false, AsError(err)
		}
	} else {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE devices SET hub_version = CASE WHEN ? != '' THEN ? ELSE hub_version END,
				boot_id = CASE WHEN ? != '' THEN ? ELSE boot_id END,
				uptime_s = ?, queued = ?, clock_synced = ?, rollback = ?,
				dropped_total = dropped_total + ?,
				battery_pct = CASE WHEN ? IS NULL THEN battery_pct ELSE ? END,
				charging = CASE WHEN ? IS NULL THEN charging ELSE ? END
			WHERE id = ? AND household_id = ?`,
			beat.Version, beat.Version, beat.BootID, beat.BootID, beat.UptimeS, beat.Queued,
			clockBit, rollbackBit, beat.Dropped,
			batterySQL, batterySQL, chargingSQL, chargingSQL,
			p.DeviceID, p.HouseholdID); err != nil {
			return false, AsError(err)
		}
	}
	if beat.Dropped > 0 {
		if err := s.noteDropped(ctx, s.db, p.HouseholdID); err != nil {
			return false, err
		}
	}
	if touch.cameOnline {
		if tx, err := s.db.BeginTx(ctx, nil); err == nil {
			if err := changes.Bump(ctx, tx, p.HouseholdID, changes.ScopeDevices); err != nil {
				_ = tx.Rollback()
			} else if err := tx.Commit(); err != nil {
				_ = tx.Rollback()
			}
		}
		if s.hints != nil {
			s.hints.PublishHint(p.HouseholdID, "devices")
		}
	}
	created, err := s.deviceTokenAge(ctx, p.HouseholdID, p.SessionID)
	if err != nil {
		return false, err
	}
	return !now.Before(created.Add(tokenRotate)), nil
}
