package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/Rhionin/stockbot/internal/clientmsg"
	"github.com/Rhionin/stockbot/internal/diagnostic"
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
)

// sentryTunnelRoute is the route inventory's literal copy of
// sentryproxy.TunnelPath; a test keeps them equal.
const sentryTunnelRoute = "/api/sentry-tunnel"

func reportServerError(r *http.Request, err error) {
	if err == nil || errors.Is(err, context.Canceled) || !sentryproxy.Enabled() {
		return
	}
	var hub *sentry.Hub
	if r != nil {
		hub = sentry.GetHubFromContext(r.Context())
	}
	if hub == nil {
		hub = sentry.CurrentHub().Clone()
	}
	cause := err
	var httpErr *HTTPError
	if errors.As(err, &httpErr) && httpErr.ReportCause != nil {
		cause = httpErr.ReportCause
	}
	hub.WithScope(func(scope *sentry.Scope) {
		scope.SetTag("error_category", sentryproxy.ErrorCategory(cause))
		scope.SetTag("error_operation", string(diagnostic.FailedOperation(cause)))
		if r != nil && r.Pattern != "" {
			scope.SetTag("route", r.Pattern)
		}
		switch {
		case sqliteBusy(err):
			scope.SetLevel(sentry.LevelWarning)
			scope.SetTag("db_busy", "true")
			hub.CaptureMessage(clientmsg.Busy)
		case sqliteNoSpace(err):
			scope.SetLevel(sentry.LevelWarning)
			scope.SetTag("db_no_space", "true")
			hub.CaptureMessage(clientmsg.NoSpace)
		default:
			hub.CaptureException(cause)
		}
	})
}
