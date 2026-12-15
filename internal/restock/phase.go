package restock

import (
	"context"

	"github.com/getsentry/sentry-go"
)

// phase opens a child span of the request's trace so it shows how the time
// splits between database reads and Go work. It returns the function that
// ends the span, and is a no-op when the context carries no span.
func phase(ctx context.Context, name string) func() {
	if sentry.SpanFromContext(ctx) == nil {
		return func() {}
	}
	span := sentry.StartSpan(ctx, name)
	return span.Finish
}
