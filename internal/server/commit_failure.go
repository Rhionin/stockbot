package server

import (
	"context"
	"errors"
	"log"
	"net/http"

	"github.com/Rhionin/stockbot/internal/clientmsg"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/scan"
)

// knownCommitFailure maps a scan-commit sentinel to the sentence and code the
// household sees. ok is false for an unexpected error, including a database
// failure; those must be logged and not copied into the response.
func knownCommitFailure(err error) (message, code string, ok bool) {
	var unlinked *scan.NoItemError
	switch {
	case errors.As(err, &unlinked):
		// A batch cannot show the link card. The single commit answers no_item
		// before it reaches this mapping.
		return inventory.ProductUnresolvedMessage, inventory.CodeProductUnresolved, true
	case errors.Is(err, scan.ErrNoneOnHand):
		return inventory.NoneOnHandMessage, inventory.CodeNoneOnHand, true
	case errors.Is(err, scan.ErrLinkTargetGone):
		return inventory.LinkTargetGoneMessage, inventory.CodeLinkTargetGone, true
	case errors.Is(err, inventory.ErrInstanceNotFound):
		return inventory.InstanceGoneMessage, inventory.CodeInstanceGone, true
	case errors.Is(err, scan.ErrNotPending):
		return inventory.NotPendingMessage, inventory.CodeNotPending, true
	case errors.Is(err, scan.ErrProductUnresolved):
		return inventory.ProductUnresolvedMessage, inventory.CodeProductUnresolved, true
	case errors.Is(err, scan.ErrScanNotFound):
		return inventory.ScanNotFoundMessage, inventory.CodeScanNotFound, true
	case errors.Is(err, scan.ErrDirectionUnset):
		return inventory.DirectionUnsetMessage, inventory.CodeDirectionUnset, true
	case errors.Is(err, scan.ErrUnitCountRange):
		return inventory.UnitCountRangeMessage, inventory.CodeUnitCountRange, true
	case errors.Is(err, scan.ErrNotStockOut):
		return inventory.NotStockOutMessage, inventory.CodeNotStockOut, true
	case errors.Is(err, scan.ErrStockInTooLarge):
		return inventory.StockInTooLargeMessage, inventory.CodeUnitCountRange, true
	default:
		return "", "", false
	}
}

// explainCommitFailure is the sentence and code for one batch entry.
// A lock or a full disk uses the same classifier as a single commit.
// Any other unrecognized error is logged and replaced with the internal sentence.
func explainCommitFailure(err error) (message, code string) {
	if message, code, ok := knownCommitFailure(err); ok {
		return message, code
	}
	// The batch handler logs a canceled request once. This must not add a line per item.
	if errors.Is(err, context.Canceled) {
		return inventory.InternalMessage, inventory.CodeInternal
	}
	if message, code, ok := storageClientResult(err); ok {
		return message, code
	}
	log.Printf("scan commit failed: %s", err)
	return inventory.InternalMessage, inventory.CodeInternal
}

func storageClientResult(err error) (message, code string, ok bool) {
	if sqliteBusy(err) {
		return clientmsg.Busy, busyErrorCode, true
	}
	if sqliteNoSpace(err) {
		return clientmsg.NoSpace, noSpaceErrorCode, true
	}
	return "", "", false
}

func commitStatus(err error) int {
	switch {
	case errors.Is(err, scan.ErrScanNotFound):
		return http.StatusNotFound
	case errors.Is(err, scan.ErrNotPending), errors.Is(err, scan.ErrDirectionUnset), errors.Is(err, scan.ErrProductUnresolved), errors.Is(err, scan.ErrNotStockOut), errors.Is(err, scan.ErrUnitCountRange), errors.Is(err, scan.ErrStockInTooLarge):
		return http.StatusBadRequest
	default:
		return http.StatusConflict
	}
}

// commitClientError is the HTTP error for a single scan commit or stock-out.
// Unexpected errors stay on the server log and answer with code internal.
func commitClientError(err error) error {
	if message, code, ok := knownCommitFailure(err); ok {
		return &HTTPError{Code: commitStatus(err), Message: message, ErrorCode: code, Err: err}
	}
	return &HTTPError{
		Code:      http.StatusInternalServerError,
		Message:   inventory.InternalMessage,
		ErrorCode: inventory.CodeInternal,
		Err:       err,
	}
}
