package app

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// FixupReportPrefix starts every report line, so a reader can find it in the
// log and in Sentry.
const FixupReportPrefix = "startup fixups: "

// FixupStatus is one startup fix's state. Count is only meaningful for a fix
// that counts households.
type FixupStatus struct {
	Name    string
	Pending bool
	Counted bool
	Count   int
	// Flag marks the retired scanner variable, which reads set or unset.
	Flag bool
}

// FixupReport says which one-time startup fixes still have work to do.
type FixupReport struct {
	Fixups []FixupStatus
}

// CheckStartupFixups reads, without writing, whether each one-time startup fix
// still has work to do. Take it before the fixes run: they write the markers
// this reads. retiredScannerValue is only checked for being non-empty.
func CheckStartupFixups(ctx context.Context, db *sql.DB, retiredScannerValue string) (FixupReport, error) {
	var report FixupReport
	for _, fix := range []struct{ name, key string }{
		{"kroger_app_cutover", krogerAppCutoverKey},
		{"kroger_legacy_connection_cleanup", krogerLegacyConnectionCleanupKey},
	} {
		var value string
		err := db.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, fix.key).Scan(&value)
		if err != nil && err != sql.ErrNoRows {
			return FixupReport{}, fmt.Errorf("could not read the %s marker: %w", fix.name, err)
		}
		report.Fixups = append(report.Fixups, FixupStatus{Name: fix.name, Pending: value != "1"})
	}

	var replan int
	err := db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM households h
		WHERE h.deleted_at IS NULL
		  AND NOT EXISTS (SELECT 1 FROM household_settings s WHERE s.household_id = h.id AND s.key = ?)`,
		replan032Key).Scan(&replan)
	if err != nil {
		return FixupReport{}, fmt.Errorf("could not count households waiting for a list refresh: %w", err)
	}
	report.Fixups = append(report.Fixups, FixupStatus{Name: "list_replan_032", Pending: replan > 0, Counted: true, Count: replan})
	report.Fixups = append(report.Fixups, FixupStatus{
		Name: "retired_scanner_variable", Pending: strings.TrimSpace(retiredScannerValue) != "", Flag: true,
	})
	return report, nil
}

// String renders one line, for example
// "startup fixups: kroger_app_cutover=done list_replan_032=pending(2) retired_scanner_variable=unset".
func (r FixupReport) String() string {
	parts := make([]string, 0, len(r.Fixups))
	for _, f := range r.Fixups {
		var state string
		switch {
		case f.Flag && f.Pending:
			state = "set"
		case f.Flag:
			state = "unset"
		case f.Pending:
			state = "pending"
		default:
			state = "done"
		}
		if f.Counted {
			state = fmt.Sprintf("%s(%d)", state, f.Count)
		}
		parts = append(parts, f.Name+"="+state)
	}
	return FixupReportPrefix + strings.Join(parts, " ")
}
