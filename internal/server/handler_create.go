package server

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
	"github.com/google/uuid"
)

type CreateHandler struct {
	Catalog     *product.Catalog
	Contributor product.UpstreamContributor
	Groups      *group.Groups
	Pantry      *inventory.Pantry
	Events      interface {
		PublishInventoryEvent(householdID string, item inventory.InventoryItem)
	}
}

func (h *CreateHandler) Handle(req Request[api.ProductWriteBody, struct{}]) (Created, error) {
	if strings.TrimSpace(req.Body.Name) == "" {
		return Created{}, BadRequest("name is required")
	}
	if err := validateWriteContribution(req.Body); err != nil {
		return Created{}, err
	}

	prod := product.Product{
		ID:            uuid.NewString(),
		Name:          req.Body.Name,
		Category:      req.Body.Category,
		UnitOfMeasure: req.Body.UnitOfMeasure,
	}
	if err := applyWrittenSize(&prod, req.Body, true); err != nil {
		return Created{}, err
	}
	if err := applySizeText(&prod, req.Body); err != nil {
		return Created{}, err
	}
	scope, err := requestScope(req.Context)
	if err != nil {
		return Created{}, err
	}
	stored, err := h.Catalog.CreateTypedProduct(req.Context, scope, prod)
	if err != nil {
		return Created{}, inputOrInternal(err)
	}

	if strings.TrimSpace(req.Body.Brand) != "" {
		if err := h.Catalog.SaveBrand(req.Context, scope, stored.ID, req.Body.Brand); err != nil {
			return Created{}, inputOrInternal(err)
		}
	}
	// A new product carries no mark yet, so only true needs a write.
	if req.Body.NoBarcode != nil && *req.Body.NoBarcode {
		if err := h.Catalog.SetNoBarcode(req.Context, scope, stored.ID, true); err != nil {
			return Created{}, inputOrInternal(err)
		}
		stored.NoBarcode = true
	}
	outcome, err := recordWriteContribution(req.Context, scope, h.Catalog, h.Contributor, req.Body, stored)
	if err != nil {
		return Created{}, err
	}
	considerGroupProduct(req.Context, scope, h.Groups, stored.ID)
	resp := api.ProductWriteResponse{Product: stored, Contribution: outcome}
	if shouldEnsureHouseholdItem(req.Body) {
		itemID, err := ensureHouseholdItem(req.Context, scope, h.Pantry, h.Events, stored.ID)
		if err != nil {
			return Created{}, err
		}
		resp.ItemID = itemID
	}
	return Created{Value: resp}, nil
}

func shouldEnsureHouseholdItem(body api.ProductWriteBody) bool {
	return strings.TrimSpace(body.Barcode) == "" || body.CreateItem
}

func ensureHouseholdItem(ctx context.Context, scope tenant.Scope, pantry *inventory.Pantry, events interface {
	PublishInventoryEvent(householdID string, item inventory.InventoryItem)
}, productID string) (string, error) {
	if pantry == nil {
		return "", InternalError(nil)
	}
	item, err := pantry.GetOrCreateItem(ctx, scope, productID)
	if err != nil {
		return "", InternalError(err)
	}
	if events != nil {
		inv, err := pantry.GetInventoryItem(ctx, scope, item.ID, time.Now(), inventory.DefaultWarningDays)
		if err == nil && inv != nil {
			events.PublishInventoryEvent(scope.HouseholdID(), *inv)
		}
	}
	return item.ID, nil
}

func considerGroupProduct(ctx context.Context, scope tenant.Scope, groups *group.Groups, productID string) {
	if groups == nil || strings.TrimSpace(productID) == "" {
		return
	}
	if err := groups.ConsiderProduct(ctx, scope, productID); err != nil {
		log.Printf("could not update group suggestions: %v", err)
	}
}

func validateWriteContribution(body api.ProductWriteBody) error {
	if err := product.ValidateContribution(body.Contribute, body.Barcode, product.ExternalSource(body.ContributeTo)); err != nil {
		return BadRequest(err.Error())
	}
	return nil
}

func recordWriteContribution(ctx context.Context, scope tenant.Scope, catalog *product.Catalog, contributor product.UpstreamContributor, body api.ProductWriteBody, prod product.Product) (*product.ShareOutcome, error) {
	return product.RecordShare(ctx, scope, catalog, contributor, product.ShareRequest{
		Contribute:            body.Contribute,
		ProductID:             prod.ID,
		Name:                  prod.Name,
		Category:              prod.Category,
		UnitOfMeasure:         prod.UnitOfMeasure,
		Quantity:              prod.UpstreamQuantity(),
		Barcode:               body.Barcode,
		Database:              product.ExternalSource(body.ContributeTo),
		ProductSource:         prod.Source,
		ProductExternalSource: prod.ExternalSource,
	})
}
