// Package appcred stores cart-provider application credentials.
// A provider's client secret is readable only inside this package. Callers that
// build an HTTP response use Public, which has no secret field.
package appcred

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// Saved is one provider's application credentials, including the secret.
// It is not safe to marshal.
type Saved struct {
	ProviderID   string
	ClientID     string
	ClientSecret string
	RedirectURI  string
	Modality     string
	// ProductAccess is nil when unknown, 0 when the app cannot use Products, 1 when it can.
	ProductAccess   *int
	ProductAccessAt string
	// ActorUserID is who saved the row. Only operator actors configure the
	// server-wide adapter at startup.
	ActorUserID string
}

// Public is the view safe to return from GET. It records that a secret exists
// without carrying the secret.
type Public struct {
	ClientID    string
	RedirectURI string
	Modality    string
	SecretSet   bool
	Source      string
}

// Vault is the data-access type for provider application credentials.
type Vault struct {
	db *sql.DB
}

// NewVault creates a Vault backed by the given database.
func NewVault(db *sql.DB) *Vault {
	return &Vault{db: db}
}

// Load returns the saved credentials for one provider. ok is false when no row
// exists. The secret is included for applying it to the provider, not for an
// HTTP response.
func (v *Vault) Load(ctx context.Context, scope tenant.Scope, providerID string) (Saved, bool, error) {
	if err := scope.Require(); err != nil {
		return Saved{}, false, err
	}
	if v == nil || v.db == nil {
		return Saved{}, false, nil
	}
	return v.loadRow(ctx, v.db, scope, providerID)
}

type queryExec interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func (v *Vault) loadRow(ctx context.Context, q queryExec, scope tenant.Scope, providerID string) (Saved, bool, error) {
	var saved Saved
	var productAccess sql.NullInt64
	var productAccessAt sql.NullString
	err := q.QueryRowContext(ctx, `
		SELECT provider_id, client_id, client_secret, redirect_uri, modality,
		       product_access, product_access_at, COALESCE(actor_user_id, '')
		FROM provider_app_credentials
		WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), providerID,
	).Scan(&saved.ProviderID, &saved.ClientID, &saved.ClientSecret, &saved.RedirectURI, &saved.Modality,
		&productAccess, &productAccessAt, &saved.ActorUserID)
	if err == sql.ErrNoRows {
		return Saved{}, false, nil
	}
	if err != nil {
		return Saved{}, false, fmt.Errorf("read provider credentials: %w", err)
	}
	if productAccess.Valid {
		n := int(productAccess.Int64)
		saved.ProductAccess = &n
	}
	if productAccessAt.Valid {
		saved.ProductAccessAt = productAccessAt.String
	}
	return saved, true, nil
}

// LoadFull is an alias for Load that includes actor_user_id and product_access fields.
func (v *Vault) LoadFull(ctx context.Context, scope tenant.Scope, providerID string) (Saved, bool, error) {
	return v.Load(ctx, scope, providerID)
}

// HasApp reports whether the household has a saved row for the provider.
func (v *Vault) HasApp(ctx context.Context, scope tenant.Scope, providerID string) (bool, error) {
	if err := scope.Require(); err != nil {
		return false, err
	}
	if v == nil || v.db == nil {
		return false, nil
	}
	var n int
	err := v.db.QueryRowContext(ctx, `
		SELECT 1 FROM provider_app_credentials
		WHERE household_id = ? AND provider_id = ? LIMIT 1`,
		scope.HouseholdID(), providerID,
	).Scan(&n)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read provider credentials: %w", err)
	}
	return true, nil
}

// Public returns the non-secret view of a saved row. ok is false when nothing
// is saved. Source is "saved" when a row exists.
func (v *Vault) Public(ctx context.Context, scope tenant.Scope, providerID string) (Public, bool, error) {
	saved, ok, err := v.Load(ctx, scope, providerID)
	if err != nil || !ok {
		return Public{}, ok, err
	}
	return Public{
		ClientID:    saved.ClientID,
		RedirectURI: saved.RedirectURI,
		Modality:    saved.Modality,
		SecretSet:   saved.ClientSecret != "",
		Source:      "saved",
	}, true, nil
}

// Save inserts or replaces the saved credentials. An empty secret keeps the
// secret already stored. The first save must include a secret.
func (v *Vault) Save(ctx context.Context, scope tenant.Scope, saved Saved) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if v == nil || v.db == nil {
		return fmt.Errorf("credential store is not available")
	}
	return v.save(ctx, v.db, scope, saved)
}
func (v *Vault) SaveTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, saved Saved) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if v == nil || v.db == nil {
		return fmt.Errorf("credential store is not available")
	}
	return v.save(ctx, tx, scope, saved)
}

func (v *Vault) save(ctx context.Context, q queryExec, scope tenant.Scope, saved Saved) error {
	existing, ok, err := v.loadRow(ctx, q, scope, saved.ProviderID)
	if err != nil {
		return err
	}
	secret := saved.ClientSecret
	if secret == "" {
		if !ok || existing.ClientSecret == "" {
			return fmt.Errorf("client secret is required")
		}
		secret = existing.ClientSecret
	}
	householdID := scope.HouseholdID()
	id := householdID + ":" + saved.ProviderID
	actor := strings.TrimSpace(saved.ActorUserID)
	now := time.Now().UTC().Format(time.RFC3339)
	var productAccess any
	var productAccessAt any
	if saved.ProductAccess != nil {
		productAccess = *saved.ProductAccess
		if saved.ProductAccessAt != "" {
			productAccessAt = saved.ProductAccessAt
		} else {
			productAccessAt = now
		}
	}
	_, err = q.ExecContext(ctx, `
		INSERT INTO provider_app_credentials
			(id, household_id, user_id, actor_user_id, provider_id, client_id, client_secret, redirect_uri, modality,
			 product_access, product_access_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (user_id, provider_id) DO UPDATE SET
			client_id = excluded.client_id,
			client_secret = excluded.client_secret,
			redirect_uri = excluded.redirect_uri,
			modality = excluded.modality,
			actor_user_id = excluded.actor_user_id,
			product_access = COALESCE(excluded.product_access, provider_app_credentials.product_access),
			product_access_at = COALESCE(excluded.product_access_at, provider_app_credentials.product_access_at),
			updated_at = excluded.updated_at
		WHERE provider_app_credentials.household_id = excluded.household_id`,
		id, householdID, householdID, actor, saved.ProviderID, saved.ClientID, secret, saved.RedirectURI, saved.Modality,
		productAccess, productAccessAt, now,
	)
	if err != nil {
		return fmt.Errorf("save provider credentials: %w", err)
	}
	return nil
}

// LoadServerProvider returns saved credentials that may configure the
// server-wide grocery adapter. Only rows on the primary household
// (households.is_primary = 1) are eligible; a non-primary row is never
// loaded, even when the primary has no row. When a server operator account
// exists, a primary row is accepted when actor_user_id is null or empty,
// equals that household's legacy_user_id (non-empty), or is any operator
// user id — operator membership in the primary household is not required.
// When no operator exists yet, any primary row is accepted. The returned
// household ID is the primary row's id when ok is true.
func (v *Vault) LoadServerProvider(ctx context.Context, providerID string) (Saved, string, bool, error) {
	if v == nil || v.db == nil {
		return Saved{}, "", false, nil
	}
	var saved Saved
	var householdID string
	err := v.db.QueryRowContext(ctx, `
		SELECT pac.household_id, pac.provider_id, pac.client_id, pac.client_secret, pac.redirect_uri, pac.modality
		FROM provider_app_credentials pac
		JOIN households h ON h.id = pac.household_id
		WHERE pac.provider_id = ?
		  AND h.is_primary = 1
		  AND (
		    NOT EXISTS (SELECT 1 FROM users WHERE operator = 1 AND deleted_at IS NULL)
		    OR (pac.actor_user_id IS NULL OR pac.actor_user_id = '')
		    OR (h.legacy_user_id != '' AND pac.actor_user_id = h.legacy_user_id)
		    OR pac.actor_user_id IN (SELECT id FROM users WHERE operator = 1 AND deleted_at IS NULL)
		  )
		ORDER BY pac.updated_at DESC
		LIMIT 1`, providerID,
	).Scan(&householdID, &saved.ProviderID, &saved.ClientID, &saved.ClientSecret, &saved.RedirectURI, &saved.Modality)
	if err == sql.ErrNoRows {
		return Saved{}, "", false, nil
	}
	if err != nil {
		return Saved{}, "", false, fmt.Errorf("read server provider credentials: %w", err)
	}
	return saved, householdID, true, nil
}

// Clear removes the saved credentials for one provider.
func (v *Vault) Clear(ctx context.Context, scope tenant.Scope, providerID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if v == nil || v.db == nil {
		return nil
	}
	_, err := v.db.ExecContext(ctx, `
		DELETE FROM provider_app_credentials WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), providerID,
	)
	if err != nil {
		return fmt.Errorf("clear provider credentials: %w", err)
	}
	return nil
}

// DeleteTx removes the saved credentials for one provider inside tx.
func DeleteTx(ctx context.Context, tx *sql.Tx, scope tenant.Scope, providerID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM provider_app_credentials WHERE household_id = ? AND provider_id = ?`,
		scope.HouseholdID(), providerID,
	); err != nil {
		return fmt.Errorf("clear provider credentials: %w", err)
	}
	return nil
}
