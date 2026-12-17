package app

import (
	"context"
	"database/sql"
	"reflect"
	"sync"
	"testing"
)

// Test binaries open thousands of empty in-memory databases and migrate each
// one, about 120 ms apiece. The first such call builds one fully migrated
// copy, and every later call loads that copy instead of replaying the
// migrations. Production never takes this path: it needs testing.Testing().
//
// Every clone has the same primary household id, where a replayed database
// draws a new one. A test that needs two households creates the second one.

// The copy is built from the shipped migrations under the default hooks, and a
// failed build is not remembered: the next caller tries again.
var migratedCopy struct {
	mu   sync.Mutex
	data []byte
}

// memoryImage is what the SQLite driver's connection offers for copying a
// whole in-memory database in and out.
type memoryImage interface {
	Serialize() ([]byte, error)
	Deserialize([]byte) error
}

func defaultPrepareMigrationSQL(_ string, sqlText string) string { return sqlText }

// canLoadMigratedCopy reports whether db is an empty in-memory database that a
// full migration run would fill exactly as the shared copy is filled. A test
// that rewrites the migration SQL, seeds rows before the household step, stops
// partway or checks the progress log needs the real run.
func canLoadMigratedCopy(db *sql.DB, stopBefore string) bool {
	if !testing.Testing() || stopBefore != "" || showMigrationProgress {
		return false
	}
	if !sameFunc(prepareMigrationSQL, defaultPrepareMigrationSQL) || !sameFunc(beforeHouseholdMigration, noHouseholdSeed) {
		return false
	}
	path, err := sqliteMainPath(db)
	if err != nil || (path != "" && path != ":memory:") {
		return false
	}
	var objects int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master`).Scan(&objects); err != nil {
		return false
	}
	return objects == 0
}

// sameFunc reports whether a test hook still holds the function the package
// ships with. Tests swap hooks for closures, which have their own code.
func sameFunc(a, b any) bool {
	return reflect.ValueOf(a).Pointer() == reflect.ValueOf(b).Pointer()
}

// loadMigratedCopy replaces the empty database behind db with the shared
// migrated copy. It reports false, leaving db untouched, when the driver
// cannot do that, and the caller then migrates as usual.
func loadMigratedCopy(db *sql.DB) bool {
	data := sharedMigratedCopy()
	if data == nil {
		return false
	}
	conn, err := db.Conn(context.Background())
	if err != nil {
		return false
	}
	defer conn.Close()
	loaded := false
	err = conn.Raw(func(driverConn any) error {
		image, ok := driverConn.(memoryImage)
		if !ok {
			return nil
		}
		if err := image.Deserialize(data); err != nil {
			return err
		}
		loaded = true
		return nil
	})
	return err == nil && loaded
}

func sharedMigratedCopy() []byte {
	migratedCopy.mu.Lock()
	defer migratedCopy.mu.Unlock()
	if migratedCopy.data == nil {
		migratedCopy.data = buildMigratedCopy()
	}
	return migratedCopy.data
}

// buildMigratedCopy migrates a scratch database with the shipped hooks, so a
// hook a test has swapped cannot end up in the copy every later test loads.
func buildMigratedCopy() []byte {
	origPrepare, origSeed, origProgress := prepareMigrationSQL, beforeHouseholdMigration, showMigrationProgress
	prepareMigrationSQL, beforeHouseholdMigration, showMigrationProgress = defaultPrepareMigrationSQL, noHouseholdSeed, false
	defer func() {
		prepareMigrationSQL, beforeHouseholdMigration, showMigrationProgress = origPrepare, origSeed, origProgress
	}()

	db, err := OpenSQLite(":memory:")
	if err != nil {
		return nil
	}
	defer db.Close()
	if err := applyMigrations(db, ""); err != nil {
		return nil
	}
	conn, err := db.Conn(context.Background())
	if err != nil {
		return nil
	}
	defer conn.Close()
	var data []byte
	err = conn.Raw(func(driverConn any) error {
		image, ok := driverConn.(memoryImage)
		if !ok {
			return sql.ErrConnDone
		}
		var err error
		data, err = image.Serialize()
		return err
	})
	if err != nil {
		return nil
	}
	return data
}
