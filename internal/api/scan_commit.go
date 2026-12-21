package api

type BackfillMoves struct {
	StockInMoveID  string `json:"stockInMoveId"`
	StockOutMoveID string `json:"stockOutMoveId"`
}

type BackfillResponse struct {
	Removed    int           `json:"removed"`
	Backfilled int           `json:"backfilled"`
	ItemID     string        `json:"itemId"`
	Backfill   BackfillMoves `json:"backfill"`
}
