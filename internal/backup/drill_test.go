package backup

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
)

var drillNow = time.Date(2026, 12, 27, 6, 0, 0, 0, time.UTC)

// drillDB writes a database with products rows and the given latest
// migration. extraTable adds a second table so a restore can lack it.
func drillDB(t *testing.T, products int, migration string, extraTable bool) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "pantry.db")
	db, err := app.OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	stmts := []string{
		`CREATE TABLE products (id TEXT PRIMARY KEY, name TEXT)`,
		`CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, applied_at DATETIME)`,
		fmt.Sprintf(`INSERT INTO schema_migrations (filename) VALUES ('%s')`, migration),
	}
	if extraTable {
		stmts = append(stmts, `CREATE TABLE households (id TEXT PRIMARY KEY)`, `INSERT INTO households VALUES ('h1')`)
	}
	for i := range products {
		stmts = append(stmts, fmt.Sprintf(`INSERT INTO products VALUES ('p%d', 'Product %d')`, i, i))
	}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

// putNightly stores an encrypted nightly backup of src taken at `at`, with a
// manifest built the way the nightly job builds it.
func putNightly(t *testing.T, store *memStore, src string, at time.Time) (dataKey string) {
	t.Helper()
	info, err := Inspect(src)
	if err != nil {
		t.Fatal(err)
	}
	_, pub := testRecipient(t)
	var buf bytes.Buffer
	if err := EncryptFile(src, pub, &buf); err != nil {
		t.Fatal(err)
	}
	body := buf.Bytes()
	sum := sha256.Sum256(body)
	dataKey, manifestKey, err := objectNames(at, "nightly")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := Manifest{
		ObjectKey:        dataKey,
		CiphertextSHA256: hex.EncodeToString(sum[:]),
		CiphertextSize:   int64(len(body)),
		PlaintextSHA256:  info.PlaintextSHA256,
		Integrity:        info.Integrity,
		Tables:           info.Tables,
		LastMigration:    info.LastMigration,
		RowTotal:         info.RowTotal,
		Reason:           "nightly",
		CreatedAt:        at.UTC().Format(time.RFC3339),
	}.marshal()
	if err != nil {
		t.Fatal(err)
	}
	store.putAt(dataKey, body, at)
	store.putAt(manifestKey, raw, at)
	return dataKey
}

func drillClass(t *testing.T, err error) string {
	t.Helper()
	if err == nil {
		t.Fatal("drill passed; want a failure")
	}
	return AlertClass(err)
}

func TestDrillPassesWhenReplicaAndNightlyAgree(t *testing.T) {
	store := newMemStore(func() time.Time { return drillNow })
	nightlySrc := drillDB(t, 10, "039_drop_placeholder_push_subscriptions.sql", true)
	key := putNightly(t, store, nightlySrc, drillNow.Add(-3*time.Hour))
	restored := drillDB(t, 12, "039_drop_placeholder_push_subscriptions.sql", true)

	report, err := Drill(context.Background(), store, restored)
	if err != nil {
		t.Fatalf("drill: %v", err)
	}
	if report.NightlyKey != key || report.Tables != 3 || report.Rows != 14 || report.NightlyAge != 3*time.Hour {
		t.Fatalf("report = %+v", report)
	}
}

func TestDrillChecksOnlyTheNewestNightly(t *testing.T) {
	store := newMemStore(func() time.Time { return drillNow })
	src := drillDB(t, 5, "039_a.sql", false)
	old := putNightly(t, store, src, drillNow.Add(-27*time.Hour))
	store.putAt(old, []byte("tampered"), drillNow.Add(-27*time.Hour))
	newest := putNightly(t, store, src, drillNow.Add(-2*time.Hour))

	report, err := Drill(context.Background(), store, src)
	if err != nil {
		t.Fatalf("drill: %v", err)
	}
	if report.NightlyKey != newest {
		t.Fatalf("checked %s, want the newest %s", report.NightlyKey, newest)
	}
}

func TestDrillFailsWhenNightlyIsStale(t *testing.T) {
	store := newMemStore(func() time.Time { return drillNow })
	src := drillDB(t, 5, "039_a.sql", false)
	putNightly(t, store, src, drillNow.Add(-27*time.Hour))

	_, err := Drill(context.Background(), store, src)
	if got := drillClass(t, err); got != "stale" {
		t.Fatalf("class = %s, want stale", got)
	}
}

func TestDrillFailsWithNoNightly(t *testing.T) {
	store := newMemStore(func() time.Time { return drillNow })
	src := drillDB(t, 5, "039_a.sql", false)

	_, err := Drill(context.Background(), store, src)
	if got := drillClass(t, err); got != "stale" {
		t.Fatalf("class = %s, want stale", got)
	}
}

func TestDrillFailsWhenNightlyObjectDoesNotMatchManifest(t *testing.T) {
	for _, tc := range []struct {
		name   string
		damage func([]byte) []byte
		want   string
	}{
		{"one byte changed", func(b []byte) []byte { b[len(b)/2] ^= 0xff; return b }, "sha256"},
		{"truncated", func(b []byte) []byte { return b[:len(b)-1] }, "size"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newMemStore(func() time.Time { return drillNow })
			src := drillDB(t, 5, "039_a.sql", false)
			at := drillNow.Add(-time.Hour)
			key := putNightly(t, store, src, at)
			body, err := store.Get(context.Background(), key)
			if err != nil {
				t.Fatal(err)
			}
			store.putAt(key, tc.damage(body), at)

			_, err = Drill(context.Background(), store, src)
			if got := drillClass(t, err); got != "integrity" || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("class = %s, err = %v; want an integrity failure about the %s", got, err, tc.want)
			}
		})
	}
}

func TestDrillFailsWhenRestoreFallsShortOfNightly(t *testing.T) {
	for _, tc := range []struct {
		name     string
		restored func(t *testing.T) string
	}{
		{"missing a table", func(t *testing.T) string { return drillDB(t, 10, "039_a.sql", false) }},
		{"older migration", func(t *testing.T) string { return drillDB(t, 10, "038_a.sql", true) }},
		{"lost most rows", func(t *testing.T) string { return drillDB(t, 3, "039_a.sql", true) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newMemStore(func() time.Time { return drillNow })
			putNightly(t, store, drillDB(t, 10, "039_a.sql", true), drillNow.Add(-time.Hour))

			_, err := Drill(context.Background(), store, tc.restored(t))
			if got := drillClass(t, err); got != "integrity" {
				t.Fatalf("class = %s, want integrity", got)
			}
		})
	}
}
