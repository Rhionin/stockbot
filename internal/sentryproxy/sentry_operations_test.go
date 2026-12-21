package sentryproxy

import (
	"testing"

	"github.com/getsentry/sentry-go"
)

func TestScrubSentryRejectsBogusOperationMetadata(t *testing.T) {
	const marker = "household metadata"
	event := scrubSentryEvent(&sentry.Event{
		Tags: map[string]string{"error_category": marker, "error_operation": marker},
		Breadcrumbs: []*sentry.Breadcrumb{
			{Category: OperationBreadcrumb, Data: map[string]any{"operation": marker, "result": "ok"}},
			{Category: OperationBreadcrumb, Data: map[string]any{"operation": "group.suggestions.seed", "result": marker}},
			{Category: OperationBreadcrumb, Type: marker, Message: marker, Data: map[string]any{
				"operation": "product.refresh.upstream", "result": "error", "duration_ms": marker,
				"upstream_status": 600, "body": marker,
			}},
			{Category: OperationBreadcrumb, Data: map[string]any{
				"operation": "product.refresh.upstream", "result": "error", "duration_ms": int64(-1),
				"upstream_status": marker,
			}},
		},
	})
	if len(event.Tags) != 0 || len(event.Breadcrumbs) != 2 {
		t.Fatalf("scrubbed tags = %v, breadcrumbs = %v", event.Tags, event.Breadcrumbs)
	}
	for _, crumb := range event.Breadcrumbs {
		if len(crumb.Data) != 2 || crumb.Data["operation"] != "product.refresh.upstream" || crumb.Data["result"] != "error" ||
			crumb.Message != "" || crumb.Type != "" {
			t.Errorf("scrubbed breadcrumb = %#v", crumb)
		}
	}
}
