package app

import (
	"database/sql"
	"testing"
)

const deviceDiagnosticsMigration = "033_device_diagnostics.sql"

// applyRecordedMigration runs one embedded migration file the way production
// would after deploy: SQL plus a schema_migrations row. Used to simulate
// 033 landing before the branch containing 032 ships.
func applyRecordedMigration(t *testing.T, conn *sql.DB, name string) {
	t.Helper()
	sqlBytes, err := migrationsFS.ReadFile("migrations/" + name)
	if err != nil {
		t.Fatalf("read migration %q: %v", name, err)
	}
	if _, err := conn.Exec(string(sqlBytes)); err != nil {
		t.Fatalf("apply migration %q: %v", name, err)
	}
	if _, err := conn.Exec(`INSERT INTO schema_migrations (filename) VALUES (?)`, name); err != nil {
		t.Fatalf("record migration %q: %v", name, err)
	}
}

func migrationRecorded(t *testing.T, conn *sql.DB, name string) bool {
	t.Helper()
	var n int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE filename = ?`, name).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n > 0
}

// TestMigrate032AppliedAfter033 locks how the runner behaves when production
// already has 033_device_diagnostics.sql but not yet 032_group_goals.sql.
func TestMigrate032AppliedAfter033(t *testing.T) {
	conn, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })

	if err := RunMigrationsThrough(conn, groupGoalsMigration); err != nil {
		t.Fatalf("migrations through 031: %v", err)
	}
	applyRecordedMigration(t, conn, deviceDiagnosticsMigration)

	if migrationRecorded(t, conn, groupGoalsMigration) {
		t.Fatal("032 should not be recorded yet")
	}
	if !migrationRecorded(t, conn, deviceDiagnosticsMigration) {
		t.Fatal("033 should be recorded")
	}
	if !tableExists(t, conn, "device_diagnostics") {
		t.Fatal("033 schema missing")
	}
	if columnExists(t, conn, "product_groups", "goal_items") {
		t.Fatal("032 DDL should not be applied yet")
	}
	if tableExists(t, conn, "migration_backup_item_targets") {
		t.Fatal("032 backup tables should not exist yet")
	}

	if err := RunMigrations(conn); err != nil {
		t.Fatalf("RunMigrations after 033-only production: %v", err)
	}

	if !migrationRecorded(t, conn, groupGoalsMigration) {
		t.Fatal("032 should be recorded after RunMigrations")
	}
	if !columnExists(t, conn, "product_groups", "goal_items") {
		t.Fatal("032 goal_items column missing after RunMigrations")
	}
	if !columnExists(t, conn, "shopping_list_items", "touched_expires_trip") {
		t.Fatal("032 touched_expires_trip column missing")
	}
	if !tableExists(t, conn, "migration_backup_item_targets") {
		t.Fatal("032 backup table missing")
	}
	if !tableExists(t, conn, "device_diagnostics") {
		t.Fatal("033 schema should remain after 032 applies")
	}

	var migrationCount int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&migrationCount); err != nil {
		t.Fatal(err)
	}

	if err := RunMigrations(conn); err != nil {
		t.Fatalf("second RunMigrations: %v", err)
	}
	var afterSecond int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&afterSecond); err != nil {
		t.Fatal(err)
	}
	if afterSecond != migrationCount {
		t.Fatalf("second RunMigrations changed schema_migrations count: before %d, after %d", migrationCount, afterSecond)
	}
}
