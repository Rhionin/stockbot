package server

import (
	"strings"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/product"
)

type UpdateHandler struct {
	Catalog     *product.Catalog
	Contributor product.UpstreamContributor
	Groups      *group.Groups
}

type updateProductPathParams struct {
	ID string `json:"id"`
}

func (h *UpdateHandler) Handle(req Request[api.ProductWriteBody, updateProductPathParams]) (api.ProductWriteResponse, error) {
	if req.PathParams.ID == "" {
		return api.ProductWriteResponse{}, BadRequest("product id is required")
	}
	if req.Body.Name == "" {
		return api.ProductWriteResponse{}, BadRequest("name is required")
	}
	if err := validateWriteContribution(req.Body); err != nil {
		return api.ProductWriteResponse{}, err
	}

	scope, err := requestScope(req.Context)
	if err != nil {
		return api.ProductWriteResponse{}, err
	}
	existing, err := h.Catalog.ProductFor(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return api.ProductWriteResponse{}, err
	}

	if existing == nil {
		return api.ProductWriteResponse{}, NotFound("product not found")
	}
	prod := *existing
	prod.ID = req.PathParams.ID
	prod.Name = req.Body.Name
	prod.Category = req.Body.Category
	prod.UnitOfMeasure = req.Body.UnitOfMeasure
	if err := applyWrittenSize(&prod, req.Body, false); err != nil {
		return api.ProductWriteResponse{}, err
	}
	if err := h.Catalog.UpdateDetails(req.Context, prod); err != nil {
		return api.ProductWriteResponse{}, inputOrInternal(err)
	}
	// The same name leaves the public catalog name free for the next refresh.
	// A different name stays on this household's override.
	if strings.TrimSpace(existing.Name) != strings.TrimSpace(req.Body.Name) {
		if err := h.Catalog.SaveDisplayName(req.Context, scope, prod.ID, req.Body.Name); err != nil {
			return api.ProductWriteResponse{}, inputOrInternal(err)
		}
	}
	// A category is this household's own; other households keep theirs.
	// An unchanged category leaves the shared one free for catalog updates.
	if strings.TrimSpace(existing.Category) != strings.TrimSpace(req.Body.Category) {
		if err := h.Catalog.SaveCategory(req.Context, scope, prod.ID, req.Body.Category); err != nil {
			return api.ProductWriteResponse{}, inputOrInternal(err)
		}
	}

	if req.Body.NoBarcode != nil {
		if err := h.Catalog.SetNoBarcode(req.Context, scope, prod.ID, *req.Body.NoBarcode); err != nil {
			return api.ProductWriteResponse{}, inputOrInternal(err)
		}
	}

	stored, err := h.Catalog.ProductFor(req.Context, scope, prod.ID)
	if err != nil {
		return api.ProductWriteResponse{}, err
	}
	if stored == nil {
		return api.ProductWriteResponse{}, NotFound("product not found")
	}

	// Provenance comes from the stored row so a product already loaded from
	// upstream is not sent again.
	outcome, err := recordWriteContribution(req.Context, scope, h.Catalog, h.Contributor, req.Body, *stored)
	if err != nil {
		return api.ProductWriteResponse{}, err
	}
	considerGroupProduct(req.Context, scope, h.Groups, stored.ID)
	return api.ProductWriteResponse{Product: *stored, Contribution: outcome}, nil
}

func applyWrittenSize(prod *product.Product, body api.ProductWriteBody, creating bool) error {
	if err := prod.ApplyTypedSize(body.NetAmount, body.NetUnit, body.NetSizeSet, creating); err != nil {
		return BadRequest(err.Error())
	}
	if err := prod.ApplyTypedPack(body.PackCount, body.PackCountSet); err != nil {
		return BadRequest(err.Error())
	}
	return nil
}

func applySizeText(prod *product.Product, body api.ProductWriteBody) error {
	if !body.SizeSet {
		return nil
	}
	text := strings.TrimSpace(body.Size)
	if text == "" {
		return nil
	}
	parsed, ok := product.ParseNetSize(text)
	if !ok {
		return BadRequest("Enter a size and a unit together.")
	}
	if parsed.HasPack && !product.ValidPackCount(parsed.PackCount) {
		return BadRequest(product.PackCountMessage)
	}
	prod.ApplyParsedSize(parsed)
	return nil
}

func inputOrInternal(err error) error {
	if product.IsInputError(err) {
		return BadRequest(err.Error())
	}
	return err
}
