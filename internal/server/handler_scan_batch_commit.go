package server

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type ScanBatchCommitHandler struct {
	AfterCommit func(ctx context.Context, scope tenant.Scope, stockOut bool, units int, productIDs []string)
	Queue       interface {
		GetScanEntry(ctx context.Context, scope tenant.Scope, id string) (*scan.ScanEntry, error)
		BatchUpdateScanEntries(ctx context.Context, scope tenant.Scope, ids []string, direction *scan.ScanDirection, unitCount *int, expiresAt *time.Time) error
		CommitStockIn(ctx context.Context, scope tenant.Scope, scanEntry *scan.ScanEntry) error
		CommitStockOut(ctx context.Context, scope tenant.Scope, scanEntry *scan.ScanEntry, instanceID *string) (int, error)
	}
}

// batchStopsOnStorageFailure is the product decision for a busy or full
// database in one batch commit. The item that failed and every item not yet
// tried share that code and sentence and are not written. Those later ids
// are not read, even when one was already committed by something else.
// Items this request already committed stay committed. Other per-item
// failures do not stop the batch.
const batchStopsOnStorageFailure = true

func batchStopsEarly(code string) bool {
	return batchStopsOnStorageFailure && (code == busyErrorCode || code == noSpaceErrorCode)
}

func (h *ScanBatchCommitHandler) Handle(req Request[api.BatchCommitRequest, struct{}]) (api.BatchCommitResponse, error) {
	if len(req.Body.ScanEntryIDs) == 0 {
		return api.BatchCommitResponse{}, BadRequest("scanEntryIds is required")
	}
	req.Body.ScanEntryIDs = uniqueInOrder(req.Body.ScanEntryIDs)

	// Validate direction if provided
	if req.Body.Direction != nil {
		dir := *req.Body.Direction
		if dir != scan.StockIn && dir != scan.StockOut {
			return api.BatchCommitResponse{}, BadRequest("invalid direction value")
		}
	}

	if req.Body.UnitCount != nil && !scan.ValidUnitCount(*req.Body.UnitCount) {
		return api.BatchCommitResponse{}, unitCountRangeError()
	}

	scope, err := requestScope(req.Context)
	if err != nil {
		return api.BatchCommitResponse{}, err
	}

	// An update-only request applies one transaction to every id. A missing id
	// is left out of that write and then reported as scan_not_found. A lock
	// or a full disk on that transaction stops the batch: every id, including
	// a missing one, gets busy or no_space, and nothing is read afterward.
	// A confirm applies those fields to each pending card as that card is
	// reached, so an unknown id stays a per-item result. A flagged card is
	// not edited. A lock rolls that card's update back, so the card stays as
	// it was. On a full disk the field edit can persist and the stock commit
	// then fails. Stock is still applied exactly once.
	applyFields := req.Body.Direction != nil || req.Body.UnitCount != nil || req.Body.ExpiresAt != nil
	response := api.BatchCommitResponse{
		UpdatedCount: len(req.Body.ScanEntryIDs),
	}
	switch {
	case req.Body.Commit:
		h.commitEach(req, scope, applyFields, &response)
	case applyFields:
		return h.updateOnly(req, scope, response)
	}
	return response, nil
}

// updateOnly applies the requested fields to every id in one transaction and
// reports ids that do not exist.
func (h *ScanBatchCommitHandler) updateOnly(req Request[api.BatchCommitRequest, struct{}], scope tenant.Scope, response api.BatchCommitResponse) (api.BatchCommitResponse, error) {
	err := h.Queue.BatchUpdateScanEntries(
		req.Context,
		scope,
		req.Body.ScanEntryIDs,
		req.Body.Direction,
		req.Body.UnitCount,
		req.Body.ExpiresAt,
	)
	if err != nil {
		if failure, ok := batchStorageFailure(req, err); ok {
			return failure, nil
		}
		return api.BatchCommitResponse{}, commitClientError(err)
	}
	failures := &batchItemFailures{req: req}
	for _, id := range req.Body.ScanEntryIDs {
		if failures.skip(id) {
			continue
		}
		entry, err := h.Queue.GetScanEntry(req.Context, scope, id)
		if err != nil {
			failures.fail(id, err)
			continue
		}
		if entry == nil {
			failures.fail(id, scan.ErrScanNotFound)
		}
	}
	response.FailedIDs = failures.ids
	response.FailedReasons = failures.reasons
	response.FailedCodes = failures.codes
	return response, nil
}

// commitEach commits every pending entry in order, applying the requested
// fields to each first, and fills the result lists on response.
func (h *ScanBatchCommitHandler) commitEach(req Request[api.BatchCommitRequest, struct{}], scope tenant.Scope, applyFields bool, response *api.BatchCommitResponse) {
	committedIDs := []string{}
	var stockOutCounts map[string]api.StockOutCount
	failures := &batchItemFailures{req: req}

	for _, id := range req.Body.ScanEntryIDs {
		if failures.skip(id) {
			continue
		}
		entry, err := h.Queue.GetScanEntry(req.Context, scope, id)
		if err != nil {
			failures.fail(id, err)
			continue
		}
		if entry == nil {
			failures.fail(id, scan.ErrScanNotFound)
			continue
		}
		if entry.Status == scan.Committed {
			committedIDs = append(committedIDs, id)
			if entry.Direction != nil && *entry.Direction == scan.StockOut &&
				entry.RemovedCount != nil && entry.RequestedCount != nil {
				if stockOutCounts == nil {
					stockOutCounts = map[string]api.StockOutCount{}
				}
				stockOutCounts[id] = api.StockOutCount{
					RemovedCount:   *entry.RemovedCount,
					RequestedCount: *entry.RequestedCount,
				}
			}
			continue
		}
		if entry.Status != scan.Pending {
			failures.fail(id, scan.ErrNotPending)
			continue
		}
		if applyFields {
			err := h.Queue.BatchUpdateScanEntries(
				req.Context,
				scope,
				[]string{id},
				req.Body.Direction,
				req.Body.UnitCount,
				req.Body.ExpiresAt,
			)
			if err != nil {
				failures.fail(id, err)
				continue
			}
			entry, err = h.Queue.GetScanEntry(req.Context, scope, id)
			if err != nil {
				failures.fail(id, err)
				continue
			}
			if entry == nil {
				failures.fail(id, scan.ErrScanNotFound)
				continue
			}
		}
		if entry.Direction == nil {
			failures.fail(id, scan.ErrDirectionUnset)
			continue
		}
		if entry.ProductID == nil || *entry.ProductID == "" {
			failures.fail(id, scan.ErrProductUnresolved)
			continue
		}
		passCommitCheck()

		var removed int
		var commitErr error
		if *entry.Direction == scan.StockIn {
			commitErr = h.Queue.CommitStockIn(req.Context, scope, entry)
		} else {
			removed, commitErr = h.Queue.CommitStockOut(req.Context, scope, entry, nil)
		}

		if commitErr != nil {
			failures.fail(id, commitErr)
			continue
		}
		committedIDs = append(committedIDs, id)
		if *entry.Direction != scan.StockOut {
			continue
		}
		if stockOutCounts == nil {
			stockOutCounts = map[string]api.StockOutCount{}
		}
		stockOutCounts[id] = api.StockOutCount{
			RemovedCount:   removed,
			RequestedCount: entry.UnitCount,
		}
	}

	response.CommittedIDs = committedIDs
	response.FailedIDs = failures.ids
	response.FailedReasons = failures.reasons
	response.FailedCodes = failures.codes
	response.StockOutCounts = stockOutCounts
	h.notifyAfterCommit(req, scope, committedIDs)
}

// notifyAfterCommit tells the AfterCommit hook which products changed.
func (h *ScanBatchCommitHandler) notifyAfterCommit(req Request[api.BatchCommitRequest, struct{}], scope tenant.Scope, committedIDs []string) {
	if h.AfterCommit == nil || len(committedIDs) == 0 {
		return
	}
	var productIDs []string
	stockOut := false
	units := 0
	for _, id := range committedIDs {
		entry, err := h.Queue.GetScanEntry(req.Context, scope, id)
		if err != nil || entry == nil {
			continue
		}
		if entry.ProductID != nil && *entry.ProductID != "" {
			productIDs = append(productIDs, *entry.ProductID)
		}
		if entry.Direction != nil && *entry.Direction == scan.StockOut {
			stockOut = true
			if entry.RemovedCount != nil {
				units += *entry.RemovedCount
			}
		}
	}
	if len(productIDs) > 0 {
		h.AfterCommit(req.Context, scope, stockOut, units, productIDs)
	}
}

// batchItemFailures records one result per id and stops after the first
// busy or no_space result. Later ids share that code and are not read.
type batchItemFailures struct {
	req           Request[api.BatchCommitRequest, struct{}]
	ids           []string
	reasons       []string
	codes         []string
	haltMessage   string
	haltCode      string
	loggedNoSpace bool
	loggedBusy    bool
	loggedCancel  bool
}

func (f *batchItemFailures) skip(id string) bool {
	if f.haltCode == "" {
		return false
	}
	recordCommitResult(&f.ids, &f.reasons, &f.codes, id, f.haltMessage, f.haltCode)
	return true
}

func (f *batchItemFailures) fail(id string, err error) {
	if errors.Is(err, context.Canceled) && !f.loggedCancel {
		slog.Info("request canceled")
		f.loggedCancel = true
	}
	message, code := explainCommitFailure(err)
	if code == noSpaceErrorCode && !f.loggedNoSpace {
		logNoSpace(f.req.RawRequest, err)
		f.loggedNoSpace = true
	}
	if code == busyErrorCode && !f.loggedBusy {
		logBusy(f.req.RawRequest, err)
		f.loggedBusy = true
	}
	recordCommitResult(&f.ids, &f.reasons, &f.codes, id, message, code)
	if batchStopsEarly(code) {
		f.haltMessage, f.haltCode = message, code
	}
}

// batchStorageFailure is the HTTP 200 for a lock or a full disk that happens
// before any item is committed. Every id gets that code. Nothing is read
// afterward to see whether an id was already committed.
func batchStorageFailure(req Request[api.BatchCommitRequest, struct{}], err error) (api.BatchCommitResponse, bool) {
	message, code, ok := storageClientResult(err)
	if !ok {
		return api.BatchCommitResponse{}, false
	}
	if code == busyErrorCode {
		logBusy(req.RawRequest, err)
	} else {
		logNoSpace(req.RawRequest, err)
	}
	response := api.BatchCommitResponse{UpdatedCount: len(req.Body.ScanEntryIDs)}
	for _, id := range req.Body.ScanEntryIDs {
		recordCommitResult(&response.FailedIDs, &response.FailedReasons, &response.FailedCodes, id, message, code)
	}
	return response, true
}

func uniqueInOrder(ids []string) []string {
	seen := make(map[string]struct{}, len(ids))
	unique := make([]string, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	return unique
}

func recordCommitResult(ids, reasons, codes *[]string, id, message, code string) {
	*ids = append(*ids, id)
	*reasons = append(*reasons, message)
	*codes = append(*codes, code)
}
