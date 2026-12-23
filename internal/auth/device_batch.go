package auth

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/changes"
)

const (
	scanPastLimit = 30 * 24 * time.Hour
	scanFuture    = 5 * time.Minute
	scanGroupGap  = 5 * time.Minute
)

type preparedScan struct {
	item    ScanInput
	reject  ScanResult
	at      time.Time
	approx  bool
	unit    int
	barcode string
	ok      bool
	match   DeviceProductMatch
}

// IngestScans writes one batch. A conflict or a rejected item does not roll
// back the other items. Nothing is written when the device is over 600 scans
// in the last minute, or when the batch is empty or larger than 50.
func (s *Service) IngestScans(ctx context.Context, p Principal, items []ScanInput, dropped int) ([]ScanResult, error) {
	if len(items) == 0 || len(items) > 50 {
		return nil, validation()
	}
	if err := s.hitScanLimit(p, len(items)); err != nil {
		return nil, err
	}
	now := s.clock()
	prepared, order, groups := s.prepareBatch(ctx, p, items, now)

	if s.deviceScanProcessor != nil {
		return s.ingestScansWithProcessor(ctx, p, items, prepared, order, groups, dropped)
	}

	touch := s.presence.note(p.DeviceID, p.HouseholdID, now)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, AsError(err)
	}
	defer tx.Rollback()
	out, created, freshDrop, err := s.writeScanBatch(ctx, tx, p, prepared, order, groups, dropped, touch, now)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, AsError(err)
	}
	s.afterScanBatch(ctx, p, touch, created, freshDrop)
	return out, nil
}

// hitScanLimit counts n scans against the device's rate limit and refuses the batch when it is over.
func (s *Service) hitScanLimit(p Principal, n int) error {
	if retry, blocked := s.limits.Blocked(s.clock(), "scan:"+p.DeviceID, scanLimit, scanWindow); blocked {
		return rateLimited(retry)
	}
	if _, blocked := s.limits.Hit(s.clock(), "scan:"+p.DeviceID, scanLimit, scanWindow); blocked {
		return rateLimited(time.Second)
	}
	for i := 1; i < n; i++ {
		if _, blocked := s.limits.Hit(s.clock(), "scan:"+p.DeviceID, scanLimit, scanWindow); blocked {
			return rateLimited(time.Second)
		}
	}
	return nil
}

// prepareBatch validates each item, looks up its product, and returns the accepted items in scan order with their burst group numbers.
func (s *Service) prepareBatch(ctx context.Context, p Principal, items []ScanInput, now time.Time) ([]preparedScan, []int, map[int]int) {
	prepared := make([]preparedScan, len(items))
	for i, item := range items {
		prepared[i] = prepareScan(item, now)
	}
	if s.productLookup != nil {
		scope, err := tenantScope(p.HouseholdID)
		if err == nil {
			for i := range prepared {
				if !prepared[i].ok {
					continue
				}
				match, err := s.productLookup.Lookup(ctx, scope, prepared[i].barcode)
				if err != nil {
					prepared[i].ok = false
					prepared[i].reject = ScanResult{ID: prepared[i].item.ID, Status: "rejected", Code: CodeValidation}
					continue
				}
				prepared[i].match = match
			}
		}
	}
	order := make([]int, 0, len(items))
	for i, item := range prepared {
		if item.ok {
			order = append(order, i)
		}
	}
	sortScanOrder(order, prepared)
	groups := map[int]int{}
	group := 1
	var prev time.Time
	for n, idx := range order {
		if n > 0 && prepared[idx].at.Sub(prev) > scanGroupGap {
			group++
		}
		groups[idx] = group
		prev = prepared[idx].at
	}
	return prepared, order, groups
}

// writeScanBatch writes the batch inside tx; the caller owns the commit.
func (s *Service) writeScanBatch(ctx context.Context, tx *sql.Tx, p Principal, prepared []preparedScan, order []int, groups map[int]int, dropped int, touch contact, now time.Time) ([]ScanResult, []createdScan, bool, error) {
	if touch.write {
		if _, err := tx.ExecContext(ctx, `
			UPDATE devices SET last_seen_at = ? WHERE id = ? AND household_id = ?`,
			stamp(now), p.DeviceID, p.HouseholdID); err != nil {
			return nil, nil, false, AsError(err)
		}
	}
	if dropped > 0 {
		if _, err := tx.ExecContext(ctx, `
			UPDATE devices SET dropped_total = dropped_total + ?
			WHERE id = ? AND household_id = ?`,
			dropped, p.DeviceID, p.HouseholdID); err != nil {
			return nil, nil, false, AsError(err)
		}
	}
	out := make([]ScanResult, len(prepared))
	var created []createdScan
	for _, idx := range order {
		result, row, err := s.insertScan(ctx, tx, p, prepared[idx], groups[idx])
		if err != nil {
			return nil, nil, false, err
		}
		out[idx] = result
		if row.ScanID != "" {
			created = append(created, row)
		}
	}
	for i, item := range prepared {
		if !item.ok {
			out[i] = item.reject
		}
	}
	freshDrop := false
	if dropped > 0 {
		var err error
		freshDrop, err = s.insertAlert(ctx, tx, p.HouseholdID, alertScansDropped, true)
		if err != nil {
			return nil, nil, false, err
		}
	}
	if err := bumpScanScopes(ctx, tx, p.HouseholdID, created, touch.cameOnline); err != nil {
		return nil, nil, false, err
	}
	return out, created, freshDrop, nil
}

func bumpScanScopes(ctx context.Context, tx *sql.Tx, householdID string, created []createdScan, cameOnline bool) error {
	if len(created) > 0 {
		if err := changes.Bump(ctx, tx, householdID, changes.ScopeScans); err != nil {
			return AsError(err)
		}
	}
	stockBump := false
	for _, row := range created {
		if row.stock {
			stockBump = true
			break
		}
	}
	if stockBump {
		if err := changes.Bump(ctx, tx, householdID, changes.ScopeStock); err != nil {
			return AsError(err)
		}
	}
	if cameOnline {
		if err := changes.Bump(ctx, tx, householdID, changes.ScopeDevices); err != nil {
			return AsError(err)
		}
	}
	return nil
}

// afterScanBatch publishes hints and starts lookups once the batch is committed.
func (s *Service) afterScanBatch(ctx context.Context, p Principal, touch contact, created []createdScan, freshDrop bool) {
	if touch.cameOnline && s.hints != nil {
		s.hints.PublishHint(p.HouseholdID, "devices")
	}
	if len(created) > 0 && s.hints != nil {
		s.hints.PublishHint(p.HouseholdID, "scans")
	}
	if s.barcodeLookup != nil {
		for _, row := range created {
			if productDigits(row.Barcode) {
				s.barcodeLookup(ctx, p.HouseholdID, row.ScanID, row.Barcode)
			}
		}
	}
	if freshDrop {
		s.announce(ctx, p.HouseholdID, alertScansDropped)
	}
}

type createdScan struct {
	ScanID  string
	Barcode string
	stock   bool
}

func prepareScan(item ScanInput, now time.Time) preparedScan {
	if item.ID == "" {
		return preparedScan{reject: ScanResult{Status: "rejected", Code: CodeValidation}}
	}
	if item.Heartbeat && !item.HasBarcode {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "accepted"}}
	}
	if item.ScannedAtInvalid {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	if !item.HasBarcode {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	barcode, ok := deviceBarcode(item.Barcode)
	if !ok || !productDigits(barcode) {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	if item.Direction != "" && item.Direction != "stock_in" && item.Direction != "stock_out" {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	unit := item.UnitCount
	if unit == 0 {
		unit = 1
	}
	if unit < 1 || unit > 999 {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	at, approx, bad := resolveScanTime(now, item)
	if bad {
		return preparedScan{reject: ScanResult{ID: item.ID, Status: "rejected", Code: CodeValidation}}
	}
	item.Barcode = barcode
	return preparedScan{item: item, at: at, approx: approx, unit: unit, barcode: barcode, ok: true}
}

func resolveScanTime(now time.Time, item ScanInput) (time.Time, bool, bool) {
	if item.ScannedAtInvalid {
		return time.Time{}, false, true
	}
	if item.HasScannedAt && withinScanWindow(now, item.ScannedAt) {
		return item.ScannedAt.UTC(), false, false
	}
	if item.AgeMs != nil && *item.AgeMs >= 0 {
		at := now.Add(-time.Duration(*item.AgeMs) * time.Millisecond)
		if withinScanWindow(now, at) {
			return at.UTC(), false, false
		}
	}
	return now.UTC(), true, false
}

func withinScanWindow(now, at time.Time) bool {
	if at.Before(now.Add(-scanPastLimit)) {
		return false
	}
	if at.After(now.Add(scanFuture)) {
		return false
	}
	return true
}

func deviceBarcode(raw string) (string, bool) {
	barcode := trimASCII(raw)
	if barcode == "" || len(barcode) > 64 || !printableASCII(barcode) {
		return "", false
	}
	if _, well, _ := NormalizePairingCode(raw); well {
		return "", false
	}
	return barcode, true
}

func productDigits(raw string) bool {
	value := trimASCII(raw)
	if value == "" || len(value) > 14 {
		return false
	}
	for i := 0; i < len(value); i++ {
		if value[i] < '0' || value[i] > '9' {
			return false
		}
	}
	return true
}

func printableASCII(value string) bool {
	for i := 0; i < len(value); i++ {
		if value[i] < 0x21 || value[i] > 0x7E {
			return false
		}
	}
	return true
}

func (s *Service) ingestScansWithProcessor(ctx context.Context, p Principal, items []ScanInput, prepared []preparedScan, order []int, groups map[int]int, dropped int) ([]ScanResult, error) {
	now := s.clock()
	touch := s.presence.note(p.DeviceID, p.HouseholdID, now)
	if touch.write || dropped > 0 {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return nil, AsError(err)
		}
		if touch.write {
			if _, err := tx.ExecContext(ctx, `
				UPDATE devices SET last_seen_at = ? WHERE id = ? AND household_id = ?`,
				stamp(now), p.DeviceID, p.HouseholdID); err != nil {
				_ = tx.Rollback()
				return nil, AsError(err)
			}
		}
		if dropped > 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE devices SET dropped_total = dropped_total + ?
				WHERE id = ? AND household_id = ?`,
				dropped, p.DeviceID, p.HouseholdID); err != nil {
				_ = tx.Rollback()
				return nil, AsError(err)
			}
		}
		if err := tx.Commit(); err != nil {
			return nil, AsError(err)
		}
	}
	out := make([]ScanResult, len(items))
	var created []createdScan
	for _, idx := range order {
		result, row, err := s.insertScan(ctx, s.db, p, prepared[idx], groups[idx])
		if err != nil {
			return nil, err
		}
		out[idx] = result
		if row.ScanID != "" {
			created = append(created, row)
		}
	}
	for i, item := range prepared {
		if !item.ok {
			out[i] = item.reject
		}
	}
	if dropped > 0 {
		if err := s.noteDropped(ctx, s.db, p.HouseholdID); err != nil {
			return nil, err
		}
	}
	if touch.cameOnline {
		if tx, err := s.db.BeginTx(ctx, nil); err == nil {
			_ = changes.Bump(ctx, tx, p.HouseholdID, changes.ScopeDevices)
			_ = tx.Commit()
		}
		if s.hints != nil {
			s.hints.PublishHint(p.HouseholdID, "devices")
		}
	}
	if len(created) > 0 && s.hints != nil {
		s.hints.PublishHint(p.HouseholdID, "scans")
	}
	if s.barcodeLookup != nil {
		for _, row := range created {
			if productDigits(row.Barcode) {
				s.barcodeLookup(ctx, p.HouseholdID, row.ScanID, row.Barcode)
			}
		}
	}
	if dropped > 0 {
		s.announce(ctx, p.HouseholdID, alertScansDropped)
	}
	return out, nil
}

func sortScanOrder(order []int, prepared []preparedScan) {
	for i := 1; i < len(order); i++ {
		j := i
		for j > 0 {
			a, b := order[j-1], order[j]
			if prepared[a].at.Before(prepared[b].at) || (prepared[a].at.Equal(prepared[b].at) && a < b) {
				break
			}
			order[j-1], order[j] = order[j], order[j-1]
			j--
		}
	}
}
