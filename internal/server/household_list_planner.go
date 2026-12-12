package server

import (
	"context"
	"database/sql"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// HouseholdListPlanner refills a household's shopping list the way the
// server does after a stock change, for one-time startup refreshes.
func HouseholdListPlanner(db *sql.DB) app.HouseholdListPlanner {
	pantry := inventory.NewPantry(db)
	list := shopping.NewStore(db)
	plan := supply.Open(db)
	return func(ctx context.Context, householdID string, now time.Time) error {
		scope, err := tenant.New(householdID)
		if err != nil {
			return err
		}
		_, err = stageShoppingPlan(ctx, scope, pantry, list, plan, now)
		return err
	}
}
