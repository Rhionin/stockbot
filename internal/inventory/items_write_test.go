package inventory_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
)

func itemRow(t *testing.T, db *sql.DB, id string) (userID string, shelved int, found bool) {
	t.Helper()
	err := db.QueryRow(`SELECT user_id, shelved FROM items WHERE id = ?`, id).Scan(&userID, &shelved)
	if err == sql.ErrNoRows {
		return "", 0, false
	}
	if err != nil {
		t.Fatal(err)
	}
	return userID, shelved, true
}

func TestItemWritesAreScopedToTheHousehold(t *testing.T) {
	_, catalog, db := newTestPantry(t)
	ctx := context.Background()
	oak := scopeOf(t, db)
	cedar := cedarScope(t, db)
	if err := catalog.CreateProduct(ctx, product.Product{ID: "prod-sample", Name: "Sample oats"}); err != nil {
		t.Fatal(err)
	}

	if err := inventory.InsertItemTx(ctx, db, oak, "", "item-oak-1", "prod-sample"); err != nil {
		t.Fatal(err)
	}
	if err := inventory.InsertItemTx(ctx, db, oak, "person-1", "item-oak-2", "prod-sample"); err != nil {
		t.Fatal(err)
	}
	if user, _, ok := itemRow(t, db, "item-oak-2"); !ok || user != "person-1" {
		t.Fatalf("item-oak-2 user = %q, found = %v", user, ok)
	}
	if err := inventory.InsertItemTx(ctx, db, cedar, "", "item-cedar-1", "prod-sample"); err != nil {
		t.Fatal(err)
	}
	if user, _, ok := itemRow(t, db, "item-oak-1"); !ok || user != oak.HouseholdID() {
		t.Fatalf("item-oak-1 user = %q, found = %v", user, ok)
	}

	if err := inventory.SetShelvedTx(ctx, db, oak, "item-oak-1", true); err != nil {
		t.Fatal(err)
	}
	if _, shelved, _ := itemRow(t, db, "item-oak-1"); shelved != 1 {
		t.Fatalf("shelved = %d", shelved)
	}
	if _, shelved, _ := itemRow(t, db, "item-cedar-1"); shelved != 0 {
		t.Fatalf("other household shelved = %d", shelved)
	}
	if err := inventory.SetShelvedTx(ctx, db, cedar, "item-oak-1", false); err != nil {
		t.Fatal(err)
	}
	if _, shelved, _ := itemRow(t, db, "item-oak-1"); shelved != 1 {
		t.Fatalf("another household unshelved this item: %d", shelved)
	}
	if err := inventory.SetShelvedTx(ctx, db, oak, "item-oak-1", false); err != nil {
		t.Fatal(err)
	}
	if _, shelved, _ := itemRow(t, db, "item-oak-1"); shelved != 0 {
		t.Fatalf("shelved = %d", shelved)
	}

	if err := inventory.ShelveAllTx(ctx, db, oak); err != nil {
		t.Fatal(err)
	}
	if _, shelved, _ := itemRow(t, db, "item-oak-1"); shelved != 1 {
		t.Fatalf("shelve all left own item at %d", shelved)
	}
	if _, shelved, _ := itemRow(t, db, "item-cedar-1"); shelved != 0 {
		t.Fatalf("shelve all changed another household: %d", shelved)
	}

	if err := inventory.DeleteItemTx(ctx, db, cedar, "item-oak-1"); err != nil {
		t.Fatal(err)
	}
	if _, _, ok := itemRow(t, db, "item-oak-1"); !ok {
		t.Fatal("another household deleted this item")
	}
	if err := inventory.DeleteItemTx(ctx, db, oak, "item-oak-1"); err != nil {
		t.Fatal(err)
	}
	if _, _, ok := itemRow(t, db, "item-oak-1"); ok {
		t.Fatal("item was not deleted")
	}
	if _, _, ok := itemRow(t, db, "item-cedar-1"); !ok {
		t.Fatal("delete removed another household's item")
	}
}
