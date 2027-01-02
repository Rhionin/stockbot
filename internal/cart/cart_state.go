package cart

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// Why a cart was restarted.
const (
	RestartPutAway = "put_away"
	RestartStale   = "stale"
)

// CartState is what the household last did with one provider's cart.
type CartState struct {
	OpenSince     time.Time
	LastSentAt    time.Time
	RestartReason string
}

// Stale reports whether the cart started more than window before now. It
// counts from the first send since the last restart, so topping the cart up
// never keeps it open past the window; rows without OpenSince fall back to the
// last send.
func (s CartState) Stale(now time.Time, window time.Duration) bool {
	started := s.OpenSince
	if started.IsZero() {
		started = s.LastSentAt
	}
	return !started.IsZero() && now.Sub(started) > window
}

func parseStateTime(v sql.NullString) time.Time {
	if !v.Valid || v.String == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339, v.String)
	if err != nil {
		return time.Time{}
	}
	return t
}

// ReadCartState returns the stored cart state; the zero value when none exists.
func ReadCartState(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, scope tenant.Scope, provider ProviderID) (CartState, error) {
	if err := scope.Require(); err != nil {
		return CartState{}, err
	}
	var open, last, reason sql.NullString
	err := q.QueryRowContext(ctx, `
		SELECT open_since, last_sent_at, restart_reason FROM provider_cart_state
		WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), string(provider)).Scan(&open, &last, &reason)
	if err == sql.ErrNoRows {
		return CartState{}, nil
	}
	if err != nil {
		return CartState{}, err
	}
	return CartState{OpenSince: parseStateTime(open), LastSentAt: parseStateTime(last), RestartReason: reason.String}, nil
}

// RecordSendTx notes a send at now: the cart is open since its first send.
func RecordSendTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, provider ProviderID, now time.Time) error {
	if err := scope.Require(); err != nil {
		return err
	}
	at := formatSendAttemptedAt(now)
	_, err := tx.ExecContext(ctx, `
		INSERT INTO provider_cart_state (household_id, provider_id, open_since, last_sent_at, restart_reason)
		VALUES (?, ?, ?, ?, NULL)
		ON CONFLICT(household_id, provider_id) DO UPDATE SET
		    open_since = COALESCE(provider_cart_state.open_since, excluded.open_since),
		    last_sent_at = excluded.last_sent_at,
		    restart_reason = NULL`,
		scope.HouseholdID(), string(provider), at, at)
	return err
}

// ResetForProviderTx clears the provider's ledger and marks its cart restarted
// for reason ("" when the owner asked for a fresh cart), inside tx.
func (l *Ledger) ResetForProviderTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, provider ProviderID, reason string, at time.Time) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE fulfillment_ledger SET requested_quantity = 0, ledger_boundary = ? WHERE household_id = ? AND provider_id = ?`,
		at.UTC(), scope.HouseholdID(), string(provider)); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO provider_cart_state (household_id, provider_id, open_since, last_sent_at, restart_reason)
		VALUES (?, ?, NULL, NULL, NULLIF(?, ''))
		ON CONFLICT(household_id, provider_id) DO UPDATE SET
		    open_since = NULL, last_sent_at = NULL, restart_reason = NULLIF(?, '')`,
		scope.HouseholdID(), string(provider), reason, reason)
	return err
}

// ResetAllProvidersTx restarts every provider the household has sent to.
func (l *Ledger) ResetAllProvidersTx(ctx context.Context, scope tenant.Scope, tx *sql.Tx, reason string, at time.Time) error {
	if err := scope.Require(); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT provider_id FROM fulfillment_ledger WHERE household_id = ?
		UNION SELECT provider_id FROM provider_cart_state WHERE household_id = ?`,
		scope.HouseholdID(), scope.HouseholdID())
	if err != nil {
		return err
	}
	var providers []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			rows.Close()
			return err
		}
		providers = append(providers, p)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, p := range providers {
		if err := l.ResetForProviderTx(ctx, scope, tx, ProviderID(p), reason, at); err != nil {
			return err
		}
	}
	return nil
}

// LedgerSentLines counts the lines with something sent since the last reset.
func LedgerSentLines(entries map[string]LedgerEntry) int {
	n := 0
	for _, e := range entries {
		if e.Requested > 0 {
			n++
		}
	}
	return n
}
