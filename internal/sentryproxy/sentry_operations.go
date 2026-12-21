package sentryproxy

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"syscall"
	"time"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/diagnostic"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/getsentry/sentry-go"
	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

const (
	sqlitePrimaryBusy   = 5
	sqlitePrimaryLocked = 6
	sqlitePrimaryFull   = 13
)

const (
	// OperationBreadcrumb is the category of the breadcrumb WithOperations adds.
	OperationBreadcrumb = "stockbot.operation"

	errorSQLiteBusy       = "sqlite_busy"
	errorSQLiteLocked     = "sqlite_locked"
	errorSQLiteConstraint = "sqlite_constraint"
	errorNoSpace          = "no_space"
	errorSQLiteOther      = "sqlite_other"
	errorBusy             = "busy"
	errorNoRows           = "sql_no_rows"
	errorTxDone           = "sql_tx_done"
	errorDeadline         = "deadline_exceeded"
	errorUpstreamHTTP     = "upstream_http"
	errorUnknown          = "unknown"
)

// WithOperations records each diagnostic operation on ctx as a scrubbed
// breadcrumb. It returns ctx unchanged when reporting is off.
func WithOperations(ctx context.Context) context.Context {
	if !sentryEnabled.Load() {
		return ctx
	}
	hub := sentry.GetHubFromContext(ctx)
	if hub == nil {
		return ctx
	}
	return diagnostic.WithRecorder(ctx, func(op diagnostic.Operation, duration time.Duration, err error) {
		result := "ok"
		if err != nil {
			result = "error"
		}
		data := map[string]any{
			"operation":   string(op),
			"result":      result,
			"duration_ms": duration.Milliseconds(),
		}
		if status := sentryUpstreamStatus(err); status != 0 {
			data["upstream_status"] = status
		}
		hub.AddBreadcrumb(&sentry.Breadcrumb{Category: OperationBreadcrumb, Data: data}, nil)
	})
}

// ErrorCategory names the kind of failure for the error_category tag.
func ErrorCategory(err error) string {
	if code := sqliteDriverCode(err); code != 0 {
		switch code & 0xff {
		case sqlitePrimaryBusy:
			return errorSQLiteBusy
		case sqlitePrimaryLocked:
			return errorSQLiteLocked
		case sqlite3.SQLITE_CONSTRAINT:
			return errorSQLiteConstraint
		case sqlitePrimaryFull:
			return errorNoSpace
		default:
			return errorSQLiteOther
		}
	}
	switch {
	case errors.Is(err, auth.ErrBusy):
		return errorBusy
	case errors.Is(err, syscall.ENOSPC):
		return errorNoSpace
	case errors.Is(err, sql.ErrNoRows):
		return errorNoRows
	case errors.Is(err, sql.ErrTxDone):
		return errorTxDone
	case errors.Is(err, context.DeadlineExceeded):
		return errorDeadline
	case sentryUpstreamStatus(err) != 0:
		return errorUpstreamHTTP
	default:
		return errorUnknown
	}
}

func sqliteDriverCode(err error) int {
	var driverErr *sqlite.Error
	if !errors.As(err, &driverErr) {
		return 0
	}
	return driverErr.Code()
}

func sentryUpstreamStatus(err error) int {
	var upstream *product.UpstreamHTTPError
	if errors.As(err, &upstream) && validUpstreamStatus(upstream.StatusCode) {
		return upstream.StatusCode
	}
	return 0
}

func validUpstreamStatus(status int) bool {
	return status >= 100 && status <= 599 && (status < 200 || status >= http.StatusMultipleChoices)
}
