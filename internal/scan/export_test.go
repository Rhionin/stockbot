package scan

import "github.com/Rhionin/stockbot/internal/tenant"

// ListQuery exposes the SQL that the queue and history reads run.
func ListQuery(scope tenant.Scope, open bool, status ScanStatus, beforeID string) (string, []any) {
	return buildListQuery(scope, listFilter{open: open, status: status, history: !open, beforeID: beforeID})
}
