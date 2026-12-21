package householdsettings_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/google/uuid"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/householdsettings"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func setup(t *testing.T) (*sql.DB, tenant.Scope, tenant.Scope) {
	t.Helper()
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := app.RunMigrations(conn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	a, err := tenant.New(uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	b, err := tenant.New(uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	return conn, a, b
}

func mustGet(t *testing.T, db *sql.DB, scope tenant.Scope, key string) (string, bool) {
	t.Helper()
	v, ok, err := householdsettings.Get(context.Background(), db, scope, key)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	return v, ok
}

func TestSetOverwriteAndDelete(t *testing.T) {
	ctx := context.Background()
	db, a, _ := setup(t)
	if _, ok := mustGet(t, db, a, "k"); ok {
		t.Fatal("key exists before set")
	}
	if err := householdsettings.Set(ctx, db, a, "k", "one"); err != nil {
		t.Fatal(err)
	}
	if err := householdsettings.Set(ctx, db, a, "k", "two"); err != nil {
		t.Fatal(err)
	}
	if v, ok := mustGet(t, db, a, "k"); !ok || v != "two" {
		t.Fatalf("got %q, %v", v, ok)
	}
	if err := householdsettings.Delete(ctx, db, a, "k"); err != nil {
		t.Fatal(err)
	}
	if _, ok := mustGet(t, db, a, "k"); ok {
		t.Fatal("key survives delete")
	}
}

func TestInsertFailsOnExistingKeyButIfAbsentKeepsValue(t *testing.T) {
	ctx := context.Background()
	db, a, _ := setup(t)
	if err := householdsettings.Insert(ctx, db, a, "k", "one"); err != nil {
		t.Fatal(err)
	}
	if err := householdsettings.Insert(ctx, db, a, "k", "two"); err == nil {
		t.Fatal("second Insert should fail on the unique key")
	}
	if err := householdsettings.InsertIfAbsent(ctx, db, a, "k", "three"); err != nil {
		t.Fatal(err)
	}
	if v, _ := mustGet(t, db, a, "k"); v != "one" {
		t.Fatalf("value = %q, want one", v)
	}
	if err := householdsettings.InsertIfAbsent(ctx, db, a, "fresh", "x"); err != nil {
		t.Fatal(err)
	}
	if v, ok := mustGet(t, db, a, "fresh"); !ok || v != "x" {
		t.Fatalf("got %q, %v", v, ok)
	}
}

func TestDeleteIfValueOnlyMatchingValue(t *testing.T) {
	ctx := context.Background()
	db, a, _ := setup(t)
	_ = householdsettings.Set(ctx, db, a, "k", "one")
	if err := householdsettings.DeleteIfValue(ctx, db, a, "k", "other"); err != nil {
		t.Fatal(err)
	}
	if _, ok := mustGet(t, db, a, "k"); !ok {
		t.Fatal("deleted despite a different value")
	}
	if err := householdsettings.DeleteIfValue(ctx, db, a, "k", "one"); err != nil {
		t.Fatal(err)
	}
	if _, ok := mustGet(t, db, a, "k"); ok {
		t.Fatal("matching value not deleted")
	}
}

func TestHouseholdsAreIsolated(t *testing.T) {
	ctx := context.Background()
	db, a, b := setup(t)
	_ = householdsettings.Set(ctx, db, a, "k", "a-value")
	if _, ok := mustGet(t, db, b, "k"); ok {
		t.Fatal("household B reads A's key")
	}
	_ = householdsettings.Set(ctx, db, b, "k", "b-value")
	_ = householdsettings.InsertIfAbsent(ctx, db, b, "k", "ignored")
	_ = householdsettings.Delete(ctx, db, b, "k")
	if v, _ := mustGet(t, db, a, "k"); v != "a-value" {
		t.Fatalf("A's value = %q after B's writes", v)
	}
	_ = householdsettings.DeleteIfValue(ctx, db, b, "k", "a-value")
	if v, _ := mustGet(t, db, a, "k"); v != "a-value" {
		t.Fatalf("A's value = %q after B's DeleteIfValue", v)
	}
}
