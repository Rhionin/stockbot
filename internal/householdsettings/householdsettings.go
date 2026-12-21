// Package householdsettings owns the household_settings table: a per-household
// key-value store. Every write to the table goes through this package so how a
// value is upserted or removed lives in one place.
package householdsettings

import (
	"context"
	"database/sql"
	"errors"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// Execer is the transaction or connection a write is already using.
type Execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// Queryer is the transaction or connection a read is already using.
type Queryer interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Set stores a value, replacing any earlier one for the key.
func Set(ctx context.Context, ex Execer, scope tenant.Scope, key, value string) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)
		ON CONFLICT(household_id, key) DO UPDATE SET value = excluded.value`,
		scope.HouseholdID(), key, value)
	return err
}

// Insert stores a value for a key that has none. A key that already exists
// fails with the database's unique-key error.
func Insert(ctx context.Context, ex Execer, scope tenant.Scope, key, value string) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)`,
		scope.HouseholdID(), key, value)
	return err
}

// InsertIfAbsent stores a value only when the key has none, and leaves an
// existing value alone without an error.
func InsertIfAbsent(ctx context.Context, ex Execer, scope tenant.Scope, key, value string) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO household_settings (household_id, key, value)
		SELECT ?, ?, ?
		WHERE NOT EXISTS (
			SELECT 1 FROM household_settings WHERE household_id = ? AND key = ?
		)`,
		scope.HouseholdID(), key, value, scope.HouseholdID(), key)
	return err
}

// Delete removes a key. A missing key is not an error.
func Delete(ctx context.Context, ex Execer, scope tenant.Scope, key string) error {
	_, err := ex.ExecContext(ctx, `
		DELETE FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), key)
	return err
}

// DeleteIfValue removes a key only while it still holds value.
func DeleteIfValue(ctx context.Context, ex Execer, scope tenant.Scope, key, value string) error {
	_, err := ex.ExecContext(ctx, `
		DELETE FROM household_settings
		WHERE household_id = ? AND key = ? AND value = ?`,
		scope.HouseholdID(), key, value)
	return err
}

// Get returns the stored value and whether the key exists.
func Get(ctx context.Context, q Queryer, scope tenant.Scope, key string) (string, bool, error) {
	var value string
	err := q.QueryRowContext(ctx, `
		SELECT value FROM household_settings WHERE household_id = ? AND key = ?`,
		scope.HouseholdID(), key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return value, true, nil
}
