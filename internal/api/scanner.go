package api

import (
	"github.com/Rhionin/stockbot/internal/scan"
)

type ScannerModeResponse struct {
	Mode scan.ScanDirection `json:"mode"`
}
