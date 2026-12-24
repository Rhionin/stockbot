package api

import "github.com/Rhionin/stockbot/internal/scan"

// LinkSuggestionsResponse answers GET /api/scans/{id}/link-suggestions.
type LinkSuggestionsResponse struct {
	Suggestions []scan.LinkSuggestion `json:"suggestions"`
}
