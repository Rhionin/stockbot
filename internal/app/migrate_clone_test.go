package app

import (
	"database/sql"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func openEmptyMemory(t *testing.T) *sql.DB {
	t.Helper()
	db, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

// schemaRows lists every schema object. The primary household id is baked into
// column defaults, and every replayed database draws its own, so it is
// replaced by a fixed word before two databases are compared.
func schemaRows(t *testing.T, db *sql.DB) []string {
	t.Helper()
	var household string
	if err := db.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&household); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT type || ' ' || name || ' ' || COALESCE(sql, '') FROM sqlite_master ORDER BY type, name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatal(err)
		}
		out = append(out, strings.ReplaceAll(line, household, "<household>"))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func appliedMigrations(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.Query(`SELECT filename FROM schema_migrations ORDER BY filename`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		out = append(out, name)
	}
	return out
}

func TestMigratedCopyMatchesAFullMigration(t *testing.T) {
	copied := openEmptyMemory(t)
	if err := RunMigrations(copied); err != nil {
		t.Fatal(err)
	}
	if sharedMigratedCopy() == nil {
		t.Fatal("a fresh in-memory database was migrated by replay, not from the shared copy")
	}

	replayed := openEmptyMemory(t)
	if err := applyMigrations(replayed, ""); err != nil {
		t.Fatal(err)
	}

	if got, want := schemaRows(t, copied), schemaRows(t, replayed); !reflect.DeepEqual(got, want) {
		t.Fatalf("the copy's schema differs from a replayed migration\ncopy: %d objects\nreplay: %d objects", len(got), len(want))
	}
	if got, want := appliedMigrations(t, copied), appliedMigrations(t, replayed); !reflect.DeepEqual(got, want) {
		t.Fatalf("the copy records migrations %v, replay records %v", got, want)
	}
}

func TestMigratedCopyKeepsWorkingAfterTheFirstCall(t *testing.T) {
	for i := 0; i < 3; i++ {
		db := openEmptyMemory(t)
		if err := RunMigrations(db); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO app_settings (key, value) VALUES ('clone-check', 'x')`); err != nil {
			t.Fatalf("database %d: %v", i, err)
		}
		if err := RunMigrations(db); err != nil {
			t.Fatalf("database %d, second run: %v", i, err)
		}
	}
	fresh := openEmptyMemory(t)
	if err := RunMigrations(fresh); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := fresh.QueryRow(`SELECT COUNT(*) FROM app_settings WHERE key = 'clone-check'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("a row written to an earlier database leaked into a new one: count=%d err=%v", n, err)
	}
}

func TestMigratedCopyLeavesAPopulatedDatabaseAlone(t *testing.T) {
	db := openEmptyMemory(t)
	if _, err := db.Exec(`CREATE TABLE keep (v TEXT); INSERT INTO keep VALUES ('still here')`); err != nil {
		t.Fatal(err)
	}
	if err := RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	var v string
	if err := db.QueryRow(`SELECT v FROM keep`).Scan(&v); err != nil || v != "still here" {
		t.Fatalf("the table that was there before the migration is gone: %q %v", v, err)
	}
	if _, err := db.Exec(`SELECT 1 FROM households LIMIT 1`); err != nil {
		t.Fatalf("migrations did not run: %v", err)
	}
}

func TestMigratedCopyIsNotUsedWhenATestRewritesMigrationSQL(t *testing.T) {
	orig := prepareMigrationSQL
	t.Cleanup(func() { prepareMigrationSQL = orig })
	var seen []string
	prepareMigrationSQL = func(name, sqlText string) string {
		seen = append(seen, name)
		return sqlText
	}
	db := openEmptyMemory(t)
	if err := RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	if len(seen) == 0 {
		t.Fatal("the rewrite hook never ran, so the database came from the shared copy")
	}
}

func TestMigratedCopyIsNotUsedForAPartialRun(t *testing.T) {
	db := openEmptyMemory(t)
	if err := RunMigrationsThrough(db, "005"); err != nil {
		t.Fatal(err)
	}
	applied := appliedMigrations(t, db)
	if len(applied) == 0 {
		t.Fatal("no migration before 005 was recorded")
	}
	for _, name := range applied {
		if strings.Compare(name, "005") >= 0 {
			t.Fatalf("migration %s ran past the stop", name)
		}
	}
}

func TestMigratedCopyIsNotUsedForAFileDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pantry.db")
	db, err := OpenSQLite("file:" + path)
	if err != nil {
		t.Fatal(err)
	}
	if err := RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := OpenSQLite("file:" + path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { reopened.Close() })
	if _, err := reopened.Exec(`SELECT 1 FROM households LIMIT 1`); err != nil {
		t.Fatalf("the migrated schema did not reach the file: %v", err)
	}
}

func TestMigratedCopyIgnoresAHookLeftSwappedBeforeTheFirstBuild(t *testing.T) {
	migratedCopy.mu.Lock()
	saved := migratedCopy.data
	migratedCopy.data = nil
	migratedCopy.mu.Unlock()
	t.Cleanup(func() {
		migratedCopy.mu.Lock()
		migratedCopy.data = saved
		migratedCopy.mu.Unlock()
	})

	origPrepare := prepareMigrationSQL
	origSeed := beforeHouseholdMigration
	t.Cleanup(func() {
		prepareMigrationSQL = origPrepare
		beforeHouseholdMigration = origSeed
	})
	prepareMigrationSQL = func(string, string) string { return "SELECT broken syntax (" }
	beforeHouseholdMigration = func(*sql.DB) error { return sql.ErrConnDone }

	if sharedMigratedCopy() == nil {
		t.Fatal("a swapped hook stopped the shared copy from being built")
	}

	prepareMigrationSQL = origPrepare
	beforeHouseholdMigration = origSeed
	fresh := openEmptyMemory(t)
	if err := RunMigrations(fresh); err != nil {
		t.Fatal(err)
	}
	replayed := openEmptyMemory(t)
	if err := applyMigrations(replayed, ""); err != nil {
		t.Fatal(err)
	}
	if got, want := schemaRows(t, fresh), schemaRows(t, replayed); !reflect.DeepEqual(got, want) {
		t.Fatal("the copy built under a swapped hook differs from the shipped migrations")
	}
}
