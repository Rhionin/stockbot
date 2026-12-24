package server

import (
	"context"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type ScanLinkSuggestionsHandler struct {
	Queue interface {
		LinkSuggestions(ctx context.Context, scope tenant.Scope, id string) ([]scan.LinkSuggestion, error)
	}
}

type linkSuggestionsPath struct {
	ID string `json:"id"`
}

func (h *ScanLinkSuggestionsHandler) Handle(req Request[struct{}, linkSuggestionsPath]) (api.LinkSuggestionsResponse, error) {
	if req.PathParams.ID == "" {
		return api.LinkSuggestionsResponse{}, BadRequest("scan entry id is required")
	}
	scope, err := requestScope(req.Context)
	if err != nil {
		return api.LinkSuggestionsResponse{}, err
	}
	suggestions, err := h.Queue.LinkSuggestions(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return api.LinkSuggestionsResponse{}, commitClientError(err)
	}
	return api.LinkSuggestionsResponse{Suggestions: suggestions}, nil
}
