package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

// householdCategoryFixture is one owner who belongs to two households that
// both stock the same shared catalog product.
type householdCategoryFixture struct {
	t       *testing.T
	owner   *accountsCaller
	catalog *product.Catalog
	first   string
	second  string
}

const householdCategoryProduct = "prod-shared-tomatoes"

func newHouseholdCategoryFixture(t *testing.T) *householdCategoryFixture {
	t.Helper()
	db, _, _, owner, first, userID := accountsOwner(t, "Cam Category", "cam@pantry.test")
	second := seedSecondHousehold(t, db, owner, "01903333-3333-7000-8000-0000000000c3")
	catalog := product.NewCatalog(db)
	if err := catalog.CreateProduct(context.Background(), product.Product{
		ID: householdCategoryProduct, Name: "Diced tomatoes", Category: "Pantry",
		UnitOfMeasure: "can", Source: product.SourceExternal,
	}); err != nil {
		t.Fatal(err)
	}
	// Items keep a legacy one-row-per-user key, so the second household's
	// row names another member.
	execSQL(t, db, `INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`,
		"item-first", userID, first, householdCategoryProduct)
	execSQL(t, db, `INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`,
		"item-second", "user-second-member", second, householdCategoryProduct)
	return &householdCategoryFixture{t: t, owner: owner, catalog: catalog, first: first, second: second}
}

func (fx *householdCategoryFixture) as(house string) *householdCategoryFixture {
	fx.owner.house = house
	return fx
}

func (fx *householdCategoryFixture) edit(body map[string]any) product.Product {
	fx.t.Helper()
	body["name"] = "Diced tomatoes"
	rec := fx.owner.authed(http.MethodPut, "/api/products/"+householdCategoryProduct, body)
	if rec.Code != http.StatusOK {
		fx.t.Fatalf("PUT product: %d %s", rec.Code, rec.Body.String())
	}
	var got product.Product
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		fx.t.Fatal(err)
	}
	return got
}

func (fx *householdCategoryFixture) product() product.Product {
	fx.t.Helper()
	rec := fx.owner.authed(http.MethodGet, "/api/products/"+householdCategoryProduct, nil)
	if rec.Code != http.StatusOK {
		fx.t.Fatalf("GET product: %d %s", rec.Code, rec.Body.String())
	}
	var got product.Product
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		fx.t.Fatal(err)
	}
	return got
}

// shelfCategory is the category the inventory list shows for the product.
func (fx *householdCategoryFixture) shelfCategory() string {
	fx.t.Helper()
	rec := fx.owner.authed(http.MethodGet, "/api/inventory", nil)
	if rec.Code != http.StatusOK {
		fx.t.Fatalf("GET inventory: %d %s", rec.Code, rec.Body.String())
	}
	var rows []struct {
		Item struct {
			ProductID string `json:"productId"`
			Product   struct {
				Category string `json:"category"`
			} `json:"product"`
		} `json:"item"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rows); err != nil {
		fx.t.Fatal(err)
	}
	for _, row := range rows {
		if row.Item.ProductID == householdCategoryProduct {
			return row.Item.Product.Category
		}
	}
	fx.t.Fatalf("inventory has no row for the product: %s", rec.Body.String())
	return ""
}

// searchCategory is the category product search shows for the product.
func (fx *householdCategoryFixture) searchCategory() string {
	fx.t.Helper()
	rec := fx.owner.authed(http.MethodGet, "/api/products/search?q="+url.QueryEscape("diced"), nil)
	if rec.Code != http.StatusOK {
		fx.t.Fatalf("search: %d %s", rec.Code, rec.Body.String())
	}
	var hits []struct {
		ProductID string `json:"productId"`
		Category  string `json:"category"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &hits); err != nil {
		var wrapped struct {
			Results []struct {
				ProductID string `json:"productId"`
				Category  string `json:"category"`
			} `json:"results"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &wrapped); err != nil {
			fx.t.Fatalf("search body: %v %s", err, rec.Body.String())
		}
		hits = wrapped.Results
	}
	for _, hit := range hits {
		if hit.ProductID == householdCategoryProduct {
			return hit.Category
		}
	}
	fx.t.Fatalf("search has no hit for the product: %s", rec.Body.String())
	return ""
}

func (fx *householdCategoryFixture) wantCategory(house, want string) {
	fx.t.Helper()
	fx.as(house)
	if got := fx.product().Category; got != want {
		fx.t.Fatalf("product category = %q, want %q", got, want)
	}
	if got := fx.shelfCategory(); got != want {
		fx.t.Fatalf("inventory category = %q, want %q", got, want)
	}
	if got := fx.searchCategory(); got != want {
		fx.t.Fatalf("search category = %q, want %q", got, want)
	}
}

func TestTwoHouseholdsKeepTheirOwnProductCategory(t *testing.T) {
	fx := newHouseholdCategoryFixture(t)

	saved := fx.as(fx.first).edit(map[string]any{"category": "Baking", "unitOfMeasure": "can"})
	if saved.Category != "Baking" {
		t.Fatalf("saved category = %q, want Baking", saved.Category)
	}
	fx.wantCategory(fx.first, "Baking")
	fx.wantCategory(fx.second, "Pantry")

	fx.as(fx.second).edit(map[string]any{"category": "Canned goods", "unitOfMeasure": "can"})
	fx.wantCategory(fx.second, "Canned goods")
	fx.wantCategory(fx.first, "Baking")
}

func TestUnitAndSizeStaySharedAcrossHouseholds(t *testing.T) {
	fx := newHouseholdCategoryFixture(t)

	fx.as(fx.first).edit(map[string]any{"category": "Pantry", "unitOfMeasure": "jar", "netAmount": 15, "netUnit": "oz"})

	other := fx.as(fx.second).product()
	if other.UnitOfMeasure != "jar" {
		t.Fatalf("other household unit = %q, want jar", other.UnitOfMeasure)
	}
	if other.NetAmount == nil || *other.NetAmount != 15 || other.NetUnit != "oz" {
		t.Fatalf("other household size = %v %q, want 15 oz", other.NetAmount, other.NetUnit)
	}
	if other.Category != "Pantry" {
		t.Fatalf("other household category = %q, want Pantry", other.Category)
	}
}

func TestUneditedHouseholdFollowsCatalogCategory(t *testing.T) {
	fx := newHouseholdCategoryFixture(t)
	fx.as(fx.first).edit(map[string]any{"category": "Baking", "unitOfMeasure": "can"})
	// A household that saves the form without touching the category keeps
	// following the shared catalog.
	fx.as(fx.second).edit(map[string]any{"category": "Pantry", "unitOfMeasure": "can"})

	refreshed := product.Product{ID: householdCategoryProduct, Name: "Diced tomatoes", Category: "Canned vegetables", UnitOfMeasure: "can"}
	if err := fx.catalog.SaveRefresh(context.Background(), refreshed, time.Now()); err != nil {
		t.Fatal(err)
	}

	fx.wantCategory(fx.second, "Canned vegetables")
	fx.wantCategory(fx.first, "Baking")
}

func TestPickingTheSharedCategoryAgainFollowsTheCatalog(t *testing.T) {
	fx := newHouseholdCategoryFixture(t)
	fx.as(fx.first).edit(map[string]any{"category": "Baking", "unitOfMeasure": "can"})
	fx.as(fx.first).edit(map[string]any{"category": "Pantry", "unitOfMeasure": "can"})

	refreshed := product.Product{ID: householdCategoryProduct, Name: "Diced tomatoes", Category: "Canned vegetables", UnitOfMeasure: "can"}
	if err := fx.catalog.SaveRefresh(context.Background(), refreshed, time.Now()); err != nil {
		t.Fatal(err)
	}

	fx.wantCategory(fx.first, "Canned vegetables")
}

func TestClearedCategoryStaysClearedForThatHousehold(t *testing.T) {
	fx := newHouseholdCategoryFixture(t)

	fx.as(fx.first).edit(map[string]any{"category": "", "unitOfMeasure": "can"})

	fx.wantCategory(fx.first, "")
	fx.wantCategory(fx.second, "Pantry")
}
