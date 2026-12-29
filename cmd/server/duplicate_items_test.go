package main

import (
	"context"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
)

func TestReportDuplicateItems(t *testing.T) {
	db, _, err := app.OpenPantryN(t.TempDir()+"/p.db", 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	const pid = "p1"
	exec(`INSERT INTO products (id, name) VALUES (?, 'A')`, pid)
	insert := func(id, user, household string) {
		exec(`INSERT INTO items (id, user_id, product_id, household_id) VALUES (?, ?, ?, ?)`, id, user, pid, household)
	}
	run := func() (sent []string) {
		reportDuplicateItems(context.Background(), db, func(m string) { sent = append(sent, m) })
		return sent
	}

	insert("i1", "u1", "h1")
	insert("i2", "u2", "h2")
	if got := run(); len(got) != 0 {
		t.Fatalf("same product in two households sent %v", got)
	}

	insert("i3", "u3", "h1")
	got := run()
	if len(got) != 1 || got[0] != "duplicate items rows: 1 products" {
		t.Fatalf("sent = %v", got)
	}
	var rows int
	if err := db.QueryRow(`SELECT COUNT(*) FROM items`).Scan(&rows); err != nil || rows != 3 {
		t.Fatalf("items rows = %d, %v", rows, err)
	}
}
