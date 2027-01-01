package server

import (
	"context"
	"net/http"
	"time"

	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type ScanUpdateHandler struct {
	Queue interface {
		UpdateScanEntry(ctx context.Context, scope tenant.Scope, id string, direction *scan.ScanDirection, unitCount *int, expiresAt *time.Time, productID *string, status *scan.ScanStatus) error
		GetScanEntry(ctx context.Context, scope tenant.Scope, id string) (*scan.ScanEntry, error)
		ResolveFlaggedEntry(ctx context.Context, scope tenant.Scope, scanEntryID, productID string) error
		LinkStockOutProduct(ctx context.Context, scope tenant.Scope, scanID, productID string) (int, error)
	}
	// Catalog decides whether this household may point a scan at a product.
	Catalog interface {
		ProductFor(ctx context.Context, scope tenant.Scope, id string) (*product.Product, error)
	}
}

type updateScanRequest struct {
	Direction *scan.ScanDirection `json:"direction,omitempty"`
	UnitCount *int                `json:"unitCount,omitempty"`
	ExpiresAt *time.Time          `json:"expiresAt,omitempty"`
	ProductID *string             `json:"productId,omitempty"`
	Status    *scan.ScanStatus    `json:"status,omitempty"`
}

type updateScanPathParams struct {
	ID string `json:"id"`
}

func (h *ScanUpdateHandler) Handle(req Request[updateScanRequest, updateScanPathParams]) (*scan.ScanEntry, error) {
	if req.PathParams.ID == "" {
		return nil, BadRequest("scan entry id is required")
	}

	// Validate status if provided
	if req.Body.Status != nil {
		status := *req.Body.Status
		if status != scan.Pending && status != scan.Flagged && status != scan.Committed && status != scan.Cancelled {
			return nil, BadRequest("invalid status value")
		}
	}

	// Validate direction if provided
	if req.Body.Direction != nil {
		dir := *req.Body.Direction
		if dir != scan.StockIn && dir != scan.StockOut {
			return nil, BadRequest("invalid direction value")
		}
	}

	if req.Body.UnitCount != nil && !scan.ValidUnitCount(*req.Body.UnitCount) {
		return nil, unitCountRangeError()
	}

	scope, err := requestScope(req.Context)
	if err != nil {
		return nil, err
	}

	if req.Body.ProductID != nil {
		if resolved, handled, err := h.changeProduct(req, scope); handled || err != nil {
			return resolved, err
		}
	}

	// Standard update path for non-resolution updates
	err = h.Queue.UpdateScanEntry(
		req.Context,
		scope,
		req.PathParams.ID,
		req.Body.Direction,
		req.Body.UnitCount,
		req.Body.ExpiresAt,
		req.Body.ProductID,
		req.Body.Status,
	)
	if err != nil {
		return nil, InternalError(err)
	}

	// Return the updated entry
	entry, err := h.Queue.GetScanEntry(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return nil, InternalError(err)
	}
	if entry == nil {
		return nil, NotFound("scan entry not found")
	}

	return entry, nil
}

// changeProduct handles a request that names productId: a stock-out link, a
// flagged scan's resolution, or a refusal. handled is false when the request
// is a plain field update that the standard path writes.
func (h *ScanUpdateHandler) changeProduct(req Request[updateScanRequest, updateScanPathParams], scope tenant.Scope) (*scan.ScanEntry, bool, error) {
	entry, err := h.Queue.GetScanEntry(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return nil, true, InternalError(err)
	}
	if entry == nil {
		return nil, true, NotFound("scan entry not found")
	}
	// productId with pending is the link. Any other status is a second change.
	if req.Body.Status != nil && *req.Body.Status != scan.Pending {
		return nil, true, &HTTPError{
			Code:      http.StatusBadRequest,
			Message:   inventory.ConflictingFieldsMessage,
			ErrorCode: inventory.CodeConflictingFields,
		}
	}

	visible, err := h.productVisible(req.Context, scope, *req.Body.ProductID)
	if err != nil {
		return nil, true, InternalError(err)
	}

	// A stock-out link writes the barcode override and the household item
	// without stocking anything. Flagged stock-in stays on ResolveFlaggedEntry.
	if entry.Direction != nil && *entry.Direction == scan.StockOut &&
		(entry.Status == scan.Pending || entry.Status == scan.Flagged) {
		if !visible {
			return nil, true, commitClientError(scan.ErrLinkTargetGone)
		}
		linked, err := h.linkStockOut(req, scope)
		return linked, true, err
	}
	if !visible {
		return nil, true, NotFound("product not found")
	}

	// If the entry is currently flagged and we're setting a productID,
	// use ResolveFlaggedEntry which handles barcode override creation
	if entry.Status == scan.Flagged {
		err := h.Queue.ResolveFlaggedEntry(req.Context, scope, req.PathParams.ID, *req.Body.ProductID)
		if err != nil {
			return nil, true, InternalError(err)
		}

		// Return the resolved entry
		resolved, err := h.Queue.GetScanEntry(req.Context, scope, req.PathParams.ID)
		if err != nil {
			return nil, true, InternalError(err)
		}
		return resolved, true, nil
	}
	return nil, false, nil
}

// productVisible reports whether this household may point a scan at the
// product. Another household's typed product answers like an unknown id, so
// a known id neither leaks its details nor gains this household a claim on it.
// An empty id clears the scan's product and needs no check.
func (h *ScanUpdateHandler) productVisible(ctx context.Context, scope tenant.Scope, productID string) (bool, error) {
	if productID == "" {
		return true, nil
	}
	got, err := h.Catalog.ProductFor(ctx, scope, productID)
	if err != nil {
		return false, err
	}
	return got != nil, nil
}

func (h *ScanUpdateHandler) linkStockOut(req Request[updateScanRequest, updateScanPathParams], scope tenant.Scope) (*scan.ScanEntry, error) {
	onHand, err := h.Queue.LinkStockOutProduct(req.Context, scope, req.PathParams.ID, *req.Body.ProductID)
	if err != nil {
		if _, _, ok := knownCommitFailure(err); ok {
			return nil, commitClientError(err)
		}
		return nil, InternalError(err)
	}
	if req.Body.Direction != nil || req.Body.UnitCount != nil || req.Body.ExpiresAt != nil {
		if err := h.Queue.UpdateScanEntry(
			req.Context,
			scope,
			req.PathParams.ID,
			req.Body.Direction,
			req.Body.UnitCount,
			req.Body.ExpiresAt,
			nil,
			nil,
		); err != nil {
			return nil, InternalError(err)
		}
	}
	linked, err := h.Queue.GetScanEntry(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return nil, InternalError(err)
	}
	if linked == nil {
		return nil, NotFound("scan entry not found")
	}
	linked.OnHand = &onHand
	return linked, nil
}
