package inventory

import (
	"context"
	"database/sql"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// ItemExecer is the transaction or connection an items write is already using.
type ItemExecer interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// InsertItemTx adds an items row for a product. An empty userID records the
// household id, which is what household-level writers pass.
func InsertItemTx(ctx context.Context, ex ItemExecer, scope tenant.Scope, userID, id, productID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	if userID == "" {
		userID = scope.HouseholdID()
	}
	_, err := ex.ExecContext(ctx,
		`INSERT INTO items (id, user_id, household_id, product_id) VALUES (?, ?, ?, ?)`,
		id, userID, scope.HouseholdID(), productID)
	return err
}

// SetShelvedTx shelves (hides) or unshelves one item.
func SetShelvedTx(ctx context.Context, ex ItemExecer, scope tenant.Scope, itemID string, shelved bool) error {
	if err := scope.Require(); err != nil {
		return err
	}
	value := 0
	if shelved {
		value = 1
	}
	_, err := ex.ExecContext(ctx, `UPDATE items SET shelved = ? WHERE id = ? AND household_id = ?`, value, itemID, scope.HouseholdID())
	return err
}

// ShelveAllTx hides every item in the household, keeping the rows so their
// targets can reattach.
func ShelveAllTx(ctx context.Context, ex ItemExecer, scope tenant.Scope) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx, `UPDATE items SET shelved = 1 WHERE household_id = ?`, scope.HouseholdID())
	return err
}

// DeleteItemTx removes one item from the household.
func DeleteItemTx(ctx context.Context, ex ItemExecer, scope tenant.Scope, itemID string) error {
	if err := scope.Require(); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx, `DELETE FROM items WHERE household_id = ? AND id = ?`, scope.HouseholdID(), itemID)
	return err
}
