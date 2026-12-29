package history

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
)

func openReaderJournal(t *testing.T) (*Journal, *sql.DB, string, string) {
	t.Helper()
	writer, reader, err := app.OpenPantry(filepath.Join(t.TempDir(), "pantry.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { writer.Close(); reader.Close() })
	if err := app.RunMigrations(writer); err != nil {
		t.Fatal(err)
	}
	household := scopeOf(t, writer).HouseholdID()
	execHistory(t, writer, `INSERT INTO products (id, name, category, unit_of_measure) VALUES ('prod-oats', 'Rolled Oats', 'Pantry', 'unit')`)
	execHistory(t, writer, `INSERT INTO items (id, user_id, product_id, household_id) VALUES ('item-oats', ?, 'prod-oats', ?)`, household, household)
	execHistory(t, writer, `INSERT INTO product_groups (id, user_id, name, name_key, rule, household_id) VALUES ('grp-oats', ?, 'Oats', 'oats', 'same_as_ran_out', ?)`, household, household)
	execHistory(t, writer, `INSERT INTO product_group_members (product_id, group_id, household_id) VALUES ('prod-oats', 'grp-oats', ?)`, household)
	return NewJournal(writer).WithReader(reader), writer, household, "item-oats"
}

// A grouped shelf is read on the read pool: the writer's only connection is
// held for the whole call, so any write-pool use would time out.
func TestItemAndGroupHistoryStayOffTheWriter(t *testing.T) {
	journal, writer, _, itemID := openReaderJournal(t)
	scope := scopeOf(t, writer)
	now := time.Date(2026, 6, 10, 12, 0, 0, 0, time.UTC)

	held, err := writer.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	view, err := journal.ProductPage(ctx, scope, itemID, now, Page{})
	if err != nil || view.Name != "Rolled Oats" {
		t.Fatalf("item view %+v err %v", view, err)
	}
	group, err := journal.Group(ctx, scope, "grp-oats", now)
	if err != nil || group.Kind == "" {
		t.Fatalf("group view %+v err %v", group, err)
	}
}

// Older rows with no move still get grouped, through the writer.
func TestItemHistoryRepairsLegacyRowsThroughTheWriter(t *testing.T) {
	journal, writer, household, itemID := openReaderJournal(t)
	scope := scopeOf(t, writer)
	at := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	execHistory(t, writer, `INSERT INTO item_instances (id, item_id, stock_in_at, household_id) VALUES ('inst-a', ?, ?, ?)`, itemID, at, household)

	view, err := journal.ProductPage(t.Context(), scope, itemID, at.Add(time.Hour), Page{})
	if err != nil {
		t.Fatal(err)
	}
	if view.OnHand != 1 || len(view.Moves) != 1 || view.Moves[0].Direction != "in" {
		t.Fatalf("repaired view %+v", view)
	}
}
