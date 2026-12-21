package api

type InventoryStockOutResponse struct {
	StockOutMoveID string         `json:"stockOutMoveId,omitempty"`
	Backfill       *BackfillMoves `json:"backfill,omitempty"`
}
