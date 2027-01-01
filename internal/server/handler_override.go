package server

import (
	"context"

	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type OverrideCreateHandler struct {
	Catalog interface {
		ProductFor(ctx context.Context, scope tenant.Scope, id string) (*product.Product, error)
		UpsertBarcodeMapping(ctx context.Context, barcode, productID, source, userID string) error
	}
}

type createOverrideRequest struct {
	Barcode   string `json:"barcode"`
	ProductID string `json:"productId"`
}

type createOverrideResponse struct {
	Barcode   string `json:"barcode"`
	ProductID string `json:"productId"`
	Source    string `json:"source"`
}

func (h *OverrideCreateHandler) Handle(req Request[createOverrideRequest, struct{}]) (Created, error) {
	if req.Body.Barcode == "" {
		return Created{}, BadRequest("barcode is required")
	}
	if req.Body.ProductID == "" {
		return Created{}, BadRequest("productId is required")
	}

	scope, err := requestScope(req.Context)
	if err != nil {
		return Created{}, err
	}

	// Another household's typed product is as missing as an unknown id.
	visible, err := h.Catalog.ProductFor(req.Context, scope, req.Body.ProductID)
	if err != nil {
		return Created{}, InternalError(err)
	}
	if visible == nil {
		return Created{}, NotFound("product not found")
	}

	if err := h.Catalog.UpsertBarcodeMapping(req.Context, req.Body.Barcode, req.Body.ProductID, "user_override", scope.HouseholdID()); err != nil {
		return Created{}, err
	}

	resp := createOverrideResponse{
		Barcode:   req.Body.Barcode,
		ProductID: req.Body.ProductID,
		Source:    "user_override",
	}

	return Created{Value: resp}, nil
}
