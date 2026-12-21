package api

import (
	"time"

	"github.com/Rhionin/stockbot/internal/scan"
)

type BatchCommitRequest struct {
	ScanEntryIDs []string            `json:"scanEntryIds"`
	Direction    *scan.ScanDirection `json:"direction,omitempty"`
	UnitCount    *int                `json:"unitCount,omitempty"`
	ExpiresAt    *time.Time          `json:"expiresAt,omitempty"`
	Commit       bool                `json:"commit"`
	// Backfill is accepted and ignored. One batch flag cannot choose a
	// backfill for some cards and a normal commit for the others.
	Backfill bool `json:"backfill,omitzero"`
}

// StockOutCount is one committed stock-out. removedCount is how many units
// left the shelf. requestedCount is that card's unit count.
type StockOutCount struct {
	RemovedCount   int `json:"removedCount"`
	RequestedCount int `json:"requestedCount"`
}

type BatchCommitResponse struct {
	UpdatedCount int `json:"updatedCount"`
	// CommittedIDs lists scans this request committed, or confirmed as already
	// committed. An id this request did not read is left out.
	CommittedIDs  []string `json:"committedIds,omitempty"`
	FailedIDs     []string `json:"failedIds,omitempty"`
	FailedReasons []string `json:"failedReasons,omitempty"`
	// FailedCodes is parallel to FailedIDs and FailedReasons. Older clients
	// that only read the sentences keep working.
	FailedCodes []string `json:"failedCodes,omitempty"`
	// StockOutCounts is keyed by scan id, one entry per committed stock-out
	// (a full removal included). A stock-out that was already committed is
	// included again with the counts stored at that first commit. Stock-ins
	// and failed cards are left out. Failures stay parallel arrays; this is
	// a map because it is only the stock-out subset of committedIds.
	StockOutCounts map[string]StockOutCount `json:"stockOutCounts,omitempty"`
}
