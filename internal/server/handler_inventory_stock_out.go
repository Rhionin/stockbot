package server

import (
	"context"
	"errors"
	"time"

	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type InventoryStockOutHandler struct {
	Queue interface {
		StockOut(ctx context.Context, scope tenant.Scope, itemID string, at time.Time) (string, error)
		BackfillItem(ctx context.Context, scope tenant.Scope, itemID string, at time.Time) (scan.BackfillResult, error)
	}
}

type inventoryStockOutPathParams struct {
	ItemID string `json:"itemId"`
}

type inventoryStockOutRequest struct {
	Backfill bool `json:"backfill,omitempty"`
}

type InventoryStockOutResponse struct {
	StockOutMoveID string         `json:"stockOutMoveId,omitempty"`
	Backfill       *BackfillMoves `json:"backfill,omitempty"`
}

func (h *InventoryStockOutHandler) Handle(req Request[inventoryStockOutRequest, inventoryStockOutPathParams]) (InventoryStockOutResponse, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return InventoryStockOutResponse{}, err
	}
	at := time.Now().UTC()
	if req.Body.Backfill {
		result, err := h.Queue.BackfillItem(req.Context, scope, req.PathParams.ItemID, at)
		if err != nil {
			if errors.Is(err, scan.ErrItemNotFound) {
				return InventoryStockOutResponse{}, NotFound("item not found")
			}
			return InventoryStockOutResponse{}, commitClientError(err)
		}
		return InventoryStockOutResponse{
			Backfill: &BackfillMoves{
				StockInMoveID:  result.StockInMoveID,
				StockOutMoveID: result.StockOutMoveID,
			},
		}, nil
	}
	moveID, err := h.Queue.StockOut(req.Context, scope, req.PathParams.ItemID, at)
	if err != nil {
		if errors.Is(err, scan.ErrItemNotFound) {
			return InventoryStockOutResponse{}, NotFound("item not found")
		}
		return InventoryStockOutResponse{}, commitClientError(err)
	}
	return InventoryStockOutResponse{StockOutMoveID: moveID}, nil
}
