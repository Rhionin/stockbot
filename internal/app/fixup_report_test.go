package app

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"time"
)

func seedReportHouseholds(t *testing.T, db *sql.DB) {
	t.Helper()
	for i, id := range []string{"01909999-9999-7000-8000-0000000000a1", "01909999-9999-7000-8000-0000000000a2"} {
		deleted := any(nil)
		if i == 1 {
			deleted = "2026-01-02T00:00:00Z"
		}
		if _, err := db.Exec(`INSERT INTO households (id, name, restock_mode, created_at, channel_key, is_primary, deleted_at)
			VALUES (?, 'H', '', '2026-01-01T00:00:00Z', 'abcdef0123456789abcdef0123456789', 0, ?)`, id, deleted); err != nil {
			t.Fatal(err)
		}
	}
}

func fixupByName(t *testing.T, r FixupReport, name string) FixupStatus {
	t.Helper()
	for _, f := range r.Fixups {
		if f.Name == name {
			return f
		}
	}
	t.Fatalf("report has no %s: %s", name, r)
	return FixupStatus{}
}

func liveHouseholds(t *testing.T, db *sql.DB) int {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM households WHERE deleted_at IS NULL`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestStartupFixupReportPendingOnFreshDatabase(t *testing.T) {
	db := openCutoverDB(t)
	seedReportHouseholds(t, db)
	report, err := CheckStartupFixups(context.Background(), db, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"kroger_app_cutover", "kroger_legacy_connection_cleanup"} {
		if !fixupByName(t, report, name).Pending {
			t.Fatalf("%s should be pending: %s", name, report)
		}
	}
	replan := fixupByName(t, report, "list_replan_032")
	if !replan.Pending || replan.Count != liveHouseholds(t, db) {
		t.Fatalf("replan = %+v, want %d live households", replan, liveHouseholds(t, db))
	}
	if !strings.Contains(report.String(), "list_replan_032=pending(") {
		t.Fatalf("text = %s", report)
	}
}

func TestStartupFixupReportDoneAfterRealFixups(t *testing.T) {
	db := openCutoverDB(t)
	seedReportHouseholds(t, db)
	ctx := context.Background()
	if err := RunKrogerAppCutover(ctx, db, KrogerCutoverEnv{}); err != nil {
		t.Fatal(err)
	}
	if err := RunKrogerLegacyConnectionCleanup(ctx, db); err != nil {
		t.Fatal(err)
	}
	noop := func(context.Context, string, time.Time) error { return nil }
	if err := ReplanAfterGroupGoals(ctx, db, time.Now(), noop); err != nil {
		t.Fatal(err)
	}
	report, err := CheckStartupFixups(ctx, db, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"kroger_app_cutover", "kroger_legacy_connection_cleanup", "list_replan_032"} {
		if f := fixupByName(t, report, name); f.Pending || f.Count != 0 {
			t.Fatalf("%s should be done: %s", name, report)
		}
	}
	want := FixupReportPrefix + "kroger_app_cutover=done kroger_legacy_connection_cleanup=done list_replan_032=done(0) retired_scanner_variable=unset"
	if report.String() != want {
		t.Fatalf("text = %q, want %q", report.String(), want)
	}
}

func TestStartupFixupReportHidesRetiredScannerValue(t *testing.T) {
	db := openCutoverDB(t)
	const secret = "user-secret-9z"
	set, err := CheckStartupFixups(context.Background(), db, secret)
	if err != nil {
		t.Fatal(err)
	}
	if !fixupByName(t, set, "retired_scanner_variable").Pending || !strings.Contains(set.String(), "retired_scanner_variable=set") {
		t.Fatalf("text = %s", set)
	}
	if strings.Contains(set.String(), secret) {
		t.Fatalf("report leaks the value: %s", set)
	}
	unset, err := CheckStartupFixups(context.Background(), db, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(unset.String(), "retired_scanner_variable=unset") {
		t.Fatalf("text = %s", unset)
	}
}

func TestStartupFixupReportWritesNothing(t *testing.T) {
	db := openCutoverDB(t)
	seedReportHouseholds(t, db)
	count := func() (n int) {
		if err := db.QueryRow(`SELECT (SELECT COUNT(*) FROM app_settings) * 1000 + (SELECT COUNT(*) FROM household_settings)`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	var before, after int
	if err := db.QueryRow(`PRAGMA data_version`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	rows := count()
	if _, err := CheckStartupFixups(context.Background(), db, "x"); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`PRAGMA data_version`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if count() != rows || after != before {
		t.Fatalf("report wrote: rows %d -> %d, data_version %d -> %d", rows, count(), before, after)
	}
}

func TestStartupFixupReportReadFailure(t *testing.T) {
	db := openCutoverDB(t)
	db.Close()
	if _, err := CheckStartupFixups(context.Background(), db, ""); err == nil {
		t.Fatal("want an error from a closed database")
	}
}
