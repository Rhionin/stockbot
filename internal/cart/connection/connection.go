// Package connection provides data access for provider connections.
// A second package rather than a second type in internal/cart,
// precisely because of the one-data-access-type-per-package rule:
// the ledger and the connection records are two persisted concepts.
package connection

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// ConnectionState is the connection state of one provider.
type ConnectionState string

const (
	StateNotRequired    ConnectionState = "not_required"
	StateConnected      ConnectionState = "connected"
	StateReauthRequired ConnectionState = "reauth_required"
	StateDisconnected   ConnectionState = "disconnected"
)

// Connection is server-side only. No JSON tags: this type is never marshalled.
type Connection struct {
	Provider     string
	State        ConnectionState
	AccessToken  string
	RefreshToken string
	ExpiresAt    *time.Time
	AuthState    string
	AuthStateAt  *time.Time
	AppKey       string
	AuthAppKey   string
	AuthReturn   string
	GrantedScope string
}

// Directory is the data-access type for provider connections.
type Directory struct {
	db *sql.DB
}

// NewDirectory creates a new Directory backed by the given database.
func NewDirectory(db *sql.DB) *Directory {
	return &Directory{db: db}
}

// DB returns the database handle backing this directory.
func (d *Directory) DB() *sql.DB {
	return d.db
}

// Read returns the connection record for one provider, or (nil, nil) if not found.
func (d *Directory) Read(ctx context.Context, scope tenant.Scope, provider string) (*Connection, error) {
	if err := scope.Require(); err != nil {
		return nil, err
	}
	var (
		state        string
		accessToken  sql.NullString
		refreshToken sql.NullString
		expiresAt    sql.NullTime
		authState    sql.NullString
		authStateAt  sql.NullTime
		appKey       sql.NullString
		authAppKey   sql.NullString
		authReturn   sql.NullString
		grantedScope sql.NullString
	)

	canonicalID := scope.HouseholdID() + ":" + provider
	err := d.db.QueryRowContext(ctx,
		`SELECT state, access_token, refresh_token, access_token_expires_at, auth_state, auth_state_at,
		        app_key, auth_app_key, auth_return, granted_scope
		 FROM provider_connections
		 WHERE household_id = ? AND provider_id = ?
		 ORDER BY (id = ?) DESC, updated_at DESC, id ASC
		 LIMIT 1`, scope.HouseholdID(), provider, canonicalID).Scan(
		&state, &accessToken, &refreshToken, &expiresAt, &authState, &authStateAt,
		&appKey, &authAppKey, &authReturn, &grantedScope)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var stateEnum ConnectionState
	switch ConnectionState(state) {
	case StateNotRequired, StateConnected, StateReauthRequired, StateDisconnected:
		stateEnum = ConnectionState(state)
	default:
		// Default to disconnected for unknown states
		stateEnum = StateDisconnected
	}

	var expiresAtPtr *time.Time
	if expiresAt.Valid {
		expiresAtPtr = &expiresAt.Time
	}

	var authStateAtPtr *time.Time
	if authStateAt.Valid {
		authStateAtPtr = &authStateAt.Time
	}

	return &Connection{
		Provider:     provider,
		State:        stateEnum,
		AccessToken:  accessToken.String,
		RefreshToken: refreshToken.String,
		ExpiresAt:    expiresAtPtr,
		AuthState:    authState.String,
		AuthStateAt:  authStateAtPtr,
		AppKey:       appKey.String,
		AuthAppKey:   authAppKey.String,
		AuthReturn:   authReturn.String,
		GrantedScope: grantedScope.String,
	}, nil
}

// Write creates or updates the connection record for one provider.
func (d *Directory) Write(ctx context.Context, scope tenant.Scope, conn *Connection) error {
	if err := scope.Require(); err != nil {
		return err
	}
	householdID := scope.HouseholdID()
	_, err := d.db.ExecContext(ctx,
		`INSERT INTO provider_connections (id, household_id, user_id, provider_id, state, access_token, refresh_token, access_token_expires_at, auth_state, auth_state_at, app_key, auth_app_key, auth_return, granted_scope)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, provider_id) DO UPDATE SET
		     state = excluded.state,
		     access_token = excluded.access_token,
		     refresh_token = excluded.refresh_token,
		     access_token_expires_at = excluded.access_token_expires_at,
		     auth_state = excluded.auth_state,
		     auth_state_at = excluded.auth_state_at,
		     app_key = excluded.app_key,
		     auth_app_key = excluded.auth_app_key,
		     auth_return = excluded.auth_return,
		     granted_scope = excluded.granted_scope
		 WHERE provider_connections.household_id = excluded.household_id`,
		householdID+":"+conn.Provider, householdID, householdID, conn.Provider,
		string(conn.State), conn.AccessToken, conn.RefreshToken,
		conn.ExpiresAt, conn.AuthState, conn.AuthStateAt,
		nullIfEmpty(conn.AppKey), nullIfEmpty(conn.AuthAppKey), nullIfEmpty(conn.AuthReturn), nullIfEmpty(conn.GrantedScope))
	return err
}

// Disconnect clears the credentials for one provider and leaves the state as disconnected.
// Every ledger entry is left unchanged (requirement 4.3).
func (d *Directory) Disconnect(ctx context.Context, scope tenant.Scope, provider string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := d.db.ExecContext(ctx,
		`UPDATE provider_connections SET
		     state = ?, access_token = NULL, refresh_token = NULL,
		     access_token_expires_at = NULL, auth_state = NULL, auth_state_at = NULL,
		     auth_app_key = NULL, auth_return = NULL
		 WHERE household_id = ? AND provider_id = ?`,
		StateDisconnected, scope.HouseholdID(), provider)
	return err
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// GenerateAuthState creates a new authorization state for the provider.
// authAppKey and authReturn bind the pending sign-in to the household app.
func (d *Directory) GenerateAuthState(ctx context.Context, scope tenant.Scope, provider, state, authAppKey, authReturn string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	now := time.Now().UTC()
	householdID := scope.HouseholdID()
	// Insert a disconnected row when this is the first authorization attempt,
	// and on conflict touch only the single-use state so a refresh token
	// already stored for this provider is left in place.
	_, err := d.db.ExecContext(ctx,
		`INSERT INTO provider_connections (id, household_id, user_id, provider_id, state, auth_state, auth_state_at, auth_app_key, auth_return)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, provider_id) DO UPDATE SET
		     auth_state = excluded.auth_state,
		     auth_state_at = excluded.auth_state_at,
		     auth_app_key = excluded.auth_app_key,
		     auth_return = excluded.auth_return
		 WHERE provider_connections.household_id = excluded.household_id`,
		householdID+":"+provider, householdID, householdID, provider, StateDisconnected, state, now,
		nullIfEmpty(authAppKey), nullIfEmpty(authReturn))
	return err
}

// ConsumeAuthState verifies and consumes an authorization state.
// Returns true if valid, false if rejected.
// Reject an absent or mismatched state, reject past 600 seconds, reject a
// callback carrying an error parameter, and discard the state in every case.
func (d *Directory) ConsumeAuthState(ctx context.Context, scope tenant.Scope, provider, state string) (bool, error) {
	if err := scope.Require(); err != nil {
		return false, err
	}
	var (
		storedState sql.NullString
		storedAt    sql.NullTime
	)

	canonicalID := scope.HouseholdID() + ":" + provider
	err := d.db.QueryRowContext(ctx,
		`SELECT auth_state, auth_state_at FROM provider_connections
		 WHERE household_id = ? AND provider_id = ?
		 ORDER BY (id = ?) DESC, updated_at DESC, id ASC
		 LIMIT 1`,
		scope.HouseholdID(), provider, canonicalID).Scan(&storedState, &storedAt)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	// A single-use state is discarded whether accepted or rejected, so a mismatched
	// or expired guess cannot be retried against the same stored value.
	if _, err := d.db.ExecContext(ctx,
		`UPDATE provider_connections SET auth_state = NULL, auth_state_at = NULL, auth_app_key = NULL, auth_return = NULL WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), provider); err != nil {
		return false, err
	}

	if !storedState.Valid || storedState.String != state {
		return false, nil
	}
	if !storedAt.Valid || time.Since(storedAt.Time) > 600*time.Second {
		return false, nil
	}

	return true, nil
}

// DiscardAuthState clears a pending OAuth state without validating it.
func (d *Directory) DiscardAuthState(ctx context.Context, scope tenant.Scope, provider string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := d.db.ExecContext(ctx,
		`UPDATE provider_connections SET auth_state = NULL, auth_state_at = NULL, auth_app_key = NULL, auth_return = NULL WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), provider)
	return err
}

// ResetTx marks one provider's connection as needing reauthorization and drops
// its tokens inside tx. The row stays so the household sees "reconnect".
func ResetTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, provider string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
		UPDATE provider_connections SET state = 'reauth_required', access_token = NULL, refresh_token = NULL,
			access_token_expires_at = NULL, app_key = NULL, granted_scope = NULL
		WHERE household_id = ? AND provider_id = ?`, scope.HouseholdID(), provider)
	return err
}

// DeleteTx removes one provider's connection row inside tx.
func DeleteTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, provider string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `
		DELETE FROM provider_connections WHERE household_id = ? AND provider_id = ?`, scope.HouseholdID(), provider)
	return err
}
