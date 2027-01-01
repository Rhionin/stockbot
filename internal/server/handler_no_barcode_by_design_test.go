package server

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/carttest"
	"github.com/Rhionin/stockbot/internal/product"
)

func TestSendSkipsProductsMarkedWithoutBarcode(t *testing.T) {
	handler, env := setupTestWithContributor(t, nil)
	scope, beefKey := shortItemBaseline(t, handler, env, "item-beef", "prod-beef", "Ground beef")
	_, oatsKey := shortItemBaseline(t, handler, env, "item-oats", "prod-oats", "Oats")
	if err := env.ProductStore.SetNoBarcode(context.Background(), scope, "prod-beef", true); err != nil {
		t.Fatal(err)
	}
	provider := carttest.NewFake(cart.Capabilities{
		Auth:         cart.AuthNone,
		Delivery:     cart.DeliveryServerPush,
		Confirmation: cart.ConfirmPerRequest,
		Mutation:     cart.MutateAddOnly,
		Identity:     cart.IdentityDerived,
	}, carttest.NewScript())
	if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	seedDefaultExportApp(t, env.DB, string(provider.ID()))

	out := exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/export", `{"provider":"test-none-server_push"}`, http.StatusOK)

	if calls := provider.(interface{ Calls() []string }).Calls(); containsString(calls, "Add") {
		t.Fatalf("cart Add was called: %v", calls)
	}
	var sent struct {
		SkippedCount int `json:"skippedCount"`
		Results      []struct {
			ItemID string `json:"itemId"`
		} `json:"results"`
		Entries []struct {
			ItemID string `json:"itemId"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(out, &sent); err != nil {
		t.Fatal(err)
	}
	if sent.SkippedCount != 1 {
		t.Fatalf("skippedCount = %d, want 1 (only the unmarked line)", sent.SkippedCount)
	}
	for _, r := range sent.Results {
		if r.ItemID == "item-beef" {
			t.Fatal("marked item appears in the Send results")
		}
	}
	for _, e := range sent.Entries {
		if e.ItemID == "item-beef" {
			t.Fatal("marked item appears in the Send entries")
		}
	}
	doc := statusGET(t, handler, "", "test-none-server_push")
	if na := needsAttentionForLine(t, doc, oatsKey); na["reason"] != "no_barcode" {
		t.Fatalf("unscanned item reason = %v, want no_barcode", na["reason"])
	}
	for _, row := range statusItems(doc) {
		if row["lineKey"] != beefKey {
			continue
		}
		if na, ok := row["needsAttention"].(map[string]any); ok && na != nil {
			t.Fatalf("marked item flagged: %v", na)
		}
		return
	}
	t.Fatal("marked item missing from the list")
}

func containsString(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

func TestProductNoBarcodeMarkSetAndClear(t *testing.T) {
	handler, env := setupTestWithContributor(t, nil)
	createItemViaStockIn(t, env.DB, env.ProductStore, "user-1", "prod-beef", "Ground beef", "item-beef")
	put := func(body string) map[string]any {
		out := exchangeJSON(t, handler, http.MethodPut, "/api/products/prod-beef", body, http.StatusOK)
		var doc map[string]any
		if err := json.Unmarshal(out, &doc); err != nil {
			t.Fatal(err)
		}
		return doc
	}
	get := func() map[string]any {
		var doc map[string]any
		if err := json.Unmarshal(exchangeJSON(t, handler, http.MethodGet, "/api/products/prod-beef", "", http.StatusOK), &doc); err != nil {
			t.Fatal(err)
		}
		return doc
	}
	if got := put(`{"name":"Ground beef","category":"","unitOfMeasure":"","noBarcode":true}`); got["noBarcode"] != true {
		t.Fatalf("after marking, noBarcode = %v", got["noBarcode"])
	}
	if get()["noBarcode"] != true {
		t.Fatal("mark did not persist")
	}
	if got := put(`{"name":"Ground beef","category":"","unitOfMeasure":""}`); got["noBarcode"] != true {
		t.Fatal("a save that omits noBarcode must keep the mark")
	}
	if got := put(`{"name":"Ground beef","category":"","unitOfMeasure":"","noBarcode":false}`); got["noBarcode"] == true {
		t.Fatal("mark was not cleared")
	}
}

// TestProductCreateStoresNoBarcode locks #1297: create applies noBarcode the
// way update does, for the creating household only.
func TestProductCreateStoresNoBarcode(t *testing.T) {
	handler, env := setupTestWithContributor(t, nil)
	other, err := env.ProductStore.AddHousehold(context.Background(), "7d1f0c2e-5b7a-4e0a-9a51-3c1d2b9e8f10", "Other")
	if err != nil {
		t.Fatal(err)
	}
	create := func(body string) (string, any) {
		var doc map[string]any
		if err := json.Unmarshal(exchangeJSON(t, handler, http.MethodPost, "/api/products", body, http.StatusCreated), &doc); err != nil {
			t.Fatal(err)
		}
		id, _ := doc["id"].(string)
		return id, doc["noBarcode"]
	}
	stored := func(id string) any {
		var doc map[string]any
		if err := json.Unmarshal(exchangeJSON(t, handler, http.MethodGet, "/api/products/"+id, "", http.StatusOK), &doc); err != nil {
			t.Fatal(err)
		}
		return doc["noBarcode"]
	}

	id, got := create(`{"name":"Ground beef","noBarcode":true}`)
	if got != true || stored(id) != true {
		t.Fatalf("create with noBarcode true: response %v, stored %v", got, stored(id))
	}
	if marked, err := env.ProductStore.HasNoBarcode(context.Background(), other, id); err != nil || marked {
		t.Fatalf("another household sees the mark: %v (%v)", marked, err)
	}
	for _, body := range []string{`{"name":"Deli ham","noBarcode":false}`, `{"name":"Deli turkey"}`} {
		id, got := create(body)
		if got != nil || stored(id) != nil {
			t.Fatalf("%s: response %v, stored %v, want unmarked", body, got, stored(id))
		}
	}
}

func TestProductNoBarcodeRefusedForAnotherHousehold(t *testing.T) {
	handler, env := setupTestWithContributor(t, nil)
	other, err := env.ProductStore.AddHousehold(context.Background(), "7d1f0c2e-5b7a-4e0a-9a51-3c1d2b9e8f10", "Other")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.ProductStore.CreateTypedProduct(context.Background(), other, product.Product{ID: "prod-secret", Name: "Secret"}); err != nil {
		t.Fatal(err)
	}
	exchangeJSON(t, handler, http.MethodPut, "/api/products/prod-secret",
		`{"name":"Secret","category":"","unitOfMeasure":"","noBarcode":true}`, http.StatusNotFound)
	marked, err := env.ProductStore.HasNoBarcode(context.Background(), other, "prod-secret")
	if err != nil {
		t.Fatal(err)
	}
	if marked {
		t.Fatal("another household's product was marked")
	}
}

func TestMarkingAFlaggedItemClearsItsNeedsAttention(t *testing.T) {
	handler, env := setupTestWithContributor(t, nil)
	_, beefKey := shortItemBaseline(t, handler, env, "item-beef", "prod-beef", "Ground beef")
	provider := carttest.NewFake(cart.Capabilities{
		Auth:         cart.AuthNone,
		Delivery:     cart.DeliveryServerPush,
		Confirmation: cart.ConfirmPerRequest,
		Mutation:     cart.MutateAddOnly,
		Identity:     cart.IdentityDerived,
	}, carttest.NewScript())
	if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
		t.Fatal(err)
	}
	seedDefaultExportApp(t, env.DB, string(provider.ID()))

	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/export", `{"provider":"test-none-server_push"}`, http.StatusOK)
	doc := statusGET(t, handler, "", "test-none-server_push")
	if na := needsAttentionForLine(t, doc, beefKey); na["reason"] != "no_barcode" {
		t.Fatalf("before marking, reason = %v, want no_barcode", na["reason"])
	}

	exchangeJSON(t, handler, http.MethodPut, "/api/products/prod-beef",
		`{"name":"Ground beef","category":"","unitOfMeasure":"","noBarcode":true}`, http.StatusOK)
	exchangeJSON(t, handler, http.MethodPost, "/api/shopping-list/export", `{"provider":"test-none-server_push"}`, http.StatusOK)

	doc = statusGET(t, handler, "", "test-none-server_push")
	for _, row := range statusItems(doc) {
		if row["lineKey"] != beefKey {
			continue
		}
		if na, ok := row["needsAttention"].(map[string]any); ok && na != nil {
			t.Fatalf("marked item still flagged: %v", na)
		}
		return
	}
	t.Fatal("marked item missing from the list")
}
