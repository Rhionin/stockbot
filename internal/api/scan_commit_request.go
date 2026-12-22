package api

// CommitScanRequest is the body of POST /api/scans/{id}/commit.
type CommitScanRequest struct {
	InstanceID    *string `json:"instanceId,omitempty"`
	LinkProductID *string `json:"linkProductId,omitempty"`
	// Backfill commits the scan as a backfill pair; the web client omits it.
	Backfill bool `json:"backfill,omitzero"`
}
