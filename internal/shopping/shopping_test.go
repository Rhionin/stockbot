package shopping_test

import (
	"context"
	"database/sql"
	"testing"

	_ "modernc.org/sqlite"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// testDeps holds all stores needed for shopping list tests.
type testDeps struct {
	db        *sql.DB
	shopping  *shopping.Store
	inventory *inventory.Pantry
	product   *product.Catalog
}

// newTestStore opens an in-memory SQLite database, applies all migrations,
// and returns stores for shopping, inventory, and product.
func newTestStore(t *testing.T) testDeps {
	t.Helper()
	conn, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open in-memory SQLite: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := app.RunMigrations(conn); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	return testDeps{
		db:        conn,
		shopping:  shopping.NewStore(conn),
		inventory: inventory.NewPantry(conn),
		product:   product.NewCatalog(conn),
	}
}

func scopeOf(t *testing.T, db *sql.DB) tenant.Scope {
	t.Helper()
	scope, err := auth.PrimaryScope(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	return scope
}

// createTestItem creates a product and an inventory item, returning the item ID.
func createTestItem(t *testing.T, deps testDeps, ctx context.Context, productID, productName string) string {
	t.Helper()
	p := product.Product{ID: productID, Name: productName, Category: "Test"}
	if err := deps.product.CreateProduct(ctx, p); err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	item, err := deps.inventory.GetOrCreateItem(ctx, scopeOf(t, deps.db), productID)
	if err != nil {
		t.Fatalf("GetOrCreateItem: %v", err)
	}
	return item.ID
}

func TestListManualItems(t *testing.T) {
	tests := []struct {
		name        string
		setup       func(t *testing.T, deps testDeps, ctx context.Context)
		expectCount int
	}{
		{
			name:        "empty list",
			setup:       func(t *testing.T, deps testDeps, ctx context.Context) {},
			expectCount: 0,
		},
		{
			name: "returns only unpurchased manual items",
			setup: func(t *testing.T, deps testDeps, ctx context.Context) {
				scope := scopeOf(t, deps.db)
				itemID := createTestItem(t, deps, ctx, "prod-1", "Cheese")
				item1, err := deps.shopping.AddManualItem(ctx, scope, itemID, 1)
				if err != nil {
					t.Fatalf("AddManualItem: %v", err)
				}
				if _, err = deps.shopping.AddManualItem(ctx, scope, itemID, 2); err != nil {
					t.Fatalf("AddManualItem: %v", err)
				}
				if err := deps.shopping.MarkPurchased(ctx, scope, item1.ID); err != nil {
					t.Fatalf("MarkPurchased: %v", err)
				}
			},
			expectCount: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			deps := newTestStore(t)
			ctx := context.Background()
			scope := scopeOf(t, deps.db)
			tt.setup(t, deps, ctx)
			got, err := deps.shopping.ListManualItems(ctx, scope)
			if err != nil {
				t.Fatalf("ListManualItems: %v", err)
			}
			if len(got) != tt.expectCount {
				t.Fatalf("count: want %d, got %d", tt.expectCount, len(got))
			}
			for _, item := range got {
				if item.PurchasedAt != nil {
					t.Errorf("item %q: PurchasedAt should be nil for unpurchased items", item.ID)
				}
				if item.Source != "manual" {
					t.Errorf("item %q: Source want %q, got %q", item.ID, "manual", item.Source)
				}
				if item.UserID != scope.HouseholdID() {
					t.Errorf("item %q: UserID want %q, got %q", item.ID, scope.HouseholdID(), item.UserID)
				}
			}
		})
	}
}
