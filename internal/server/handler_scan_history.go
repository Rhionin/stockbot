package server

import (
	"context"
	"strings"

	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type ScanHistoryHandler struct {
	Queue interface {
		ListScanHistory(ctx context.Context, scope tenant.Scope, status scan.ScanStatus, beforeID string) ([]scan.ScanEntry, error)
	}
}

func (h *ScanHistoryHandler) Handle(req Request[struct{}, struct{}]) ([]scan.ScanEntry, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return nil, err
	}

	// before is the id of the oldest entry the client already has.
	before := strings.TrimSpace(req.RawRequest.URL.Query().Get("before"))
	entries, err := h.Queue.ListScanHistory(req.Context, scope, scan.Committed, before)
	if err != nil {
		return nil, InternalError(err)
	}

	if entries == nil {
		entries = []scan.ScanEntry{}
	}
	return entries, nil
}
