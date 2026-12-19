package trip

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// BoundaryPlanner supplies list_line_changes rows after trip_seq advances inside an open writer txn.
type BoundaryPlanner func(ctx context.Context, householdID string, tripSeq int, tx *sql.Tx) ([]BoundaryChange, error)

// PutAwayHook runs in the writer txn when a put-away cluster has just been
// recorded, whether or not trip_seq advanced.
type PutAwayHook func(ctx context.Context, scope tenant.Scope, tx *sql.Tx, now time.Time) error

// Maintainer runs skip maintenance and trip advances with the hooks the server
// wires in. The zero value runs neither hook. A nil *Maintainer is the same.
type Maintainer struct {
	// Planner supplies list_line_changes rows after trip_seq advances.
	Planner BoundaryPlanner
	// PutAway restarts the cart after a recorded put-away cluster.
	PutAway PutAwayHook
}

func (m *Maintainer) writePlannedBoundaryChanges(ctx context.Context, householdID string, tx *sql.Tx, now time.Time) error {
	if m == nil || m.Planner == nil {
		return nil
	}
	tripSeq, err := currentTripSeq(ctx, tx, householdID)
	if err != nil {
		return err
	}
	changes, err := m.Planner(ctx, householdID, tripSeq, tx)
	if err != nil {
		return fmt.Errorf("could not plan trip boundary: %w", err)
	}
	for _, ch := range changes {
		if err := WriteBoundaryChange(ctx, tx, householdID, tripSeq, now, ch); err != nil {
			return err
		}
	}
	return nil
}
