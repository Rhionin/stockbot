package server

import (
	"context"
	"errors"
	"github.com/Rhionin/stockbot/internal/sentryproxy"

	"github.com/Rhionin/stockbot/internal/diagnostic"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// RefreshHandler handles POST /api/products/{id}/refresh. It revalidates a
// cached product against Open Food Facts and responds with the row as it
// stands after the revalidation completes.
type RefreshHandler struct {
	Refresher interface {
		Refresh(ctx context.Context, productID string) (product.RefreshOutcome, error)
	}
	Catalog interface {
		GetProductByID(ctx context.Context, id string) (*product.Product, error)
	}
}

type refreshProductPathParams struct {
	ID string `json:"id"`
}

type refreshProductResponse struct {
	Product product.Product        `json:"product"`
	Outcome product.RefreshOutcome `json:"outcome"`
}

func (h *RefreshHandler) Handle(req Request[struct{}, refreshProductPathParams]) (refreshProductResponse, error) {
	if req.PathParams.ID == "" {
		return refreshProductResponse{}, BadRequest("product id is required")
	}

	ctx := sentryproxy.WithOperations(req.Context)
	outcome, err := h.Refresher.Refresh(ctx, req.PathParams.ID)
	if err != nil {
		if errors.Is(err, product.ErrRefreshTargetMissing) {
			return refreshProductResponse{}, NotFound("product not found")
		}
		return refreshProductResponse{}, providerUnavailable(product.ExternalSourceOpenFoodFacts.DisplayName(), err)
	}

	reload := diagnostic.Start(ctx, diagnostic.ProductRefreshReload)
	prod, err := h.Catalog.GetProductByID(ctx, req.PathParams.ID)
	if err := reload.End(err); err != nil {
		return refreshProductResponse{}, InternalError(err)
	}
	if prod == nil {
		return refreshProductResponse{}, NotFound("product not found")
	}
	if catalog, ok := h.Catalog.(interface {
		ProductFor(ctx context.Context, scope tenant.Scope, id string) (*product.Product, error)
	}); ok {
		if scope, scopeErr := requestScope(ctx); scopeErr == nil {
			overlay := diagnostic.Start(ctx, diagnostic.ProductRefreshOverlay)
			overlaid, overlayErr := catalog.ProductFor(ctx, scope, req.PathParams.ID)
			if overlayErr := overlay.End(overlayErr); overlayErr != nil {
				return refreshProductResponse{}, InternalError(overlayErr)
			}
			if overlaid != nil {
				prod = overlaid
			}
		}
	}

	return refreshProductResponse{Product: *prod, Outcome: outcome}, nil
}
