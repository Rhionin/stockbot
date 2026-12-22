// Package httpx holds the HTTP error type that packages below the handlers return,
// so a handler can map it to a status without those packages importing it.
package httpx

import (
	"net/http"
	"time"
)

// Error is a failure with an associated HTTP status code.
// ErrorCode, Members, and Suggestions are included in the JSON body when set,
// so a 409 can name the decision the client has to make.
// Provider is the display name on a provider_unavailable response.
type Error struct {
	Code    int
	Message string
	Err     error
	// ReportCause preserves a cause for Sentry when the handler has already
	// mapped the failure to a fixed response independent of the cause.
	ReportCause error
	ErrorCode   string
	Field       string
	Provider    string
	Members     any
	Suggestions any
	ItemID      string
	OnHand      *int
	CheckReason string
	Retry       time.Duration
	Blockers    any
	// AmountAvailable and AmountUnit tell a join prompt whether it can offer
	// a total by size.
	AmountAvailable *bool
	AmountUnit      *string
}

func (e *Error) Error() string {
	if e.Message != "" {
		return e.Message
	}
	if e.Err != nil {
		return e.Err.Error()
	}
	return http.StatusText(e.Code)
}

func (e *Error) Unwrap() error {
	return e.Err
}

// Internal wraps an unexpected failure as a 500.
func Internal(err error) error {
	return &Error{Code: http.StatusInternalServerError, Err: err}
}
