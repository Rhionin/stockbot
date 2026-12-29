package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// groupsFailingList fails the group-membership read and counts planned-line saves.
type groupsFailingList struct {
	*shopping.Store
	saves int
}

func (l *groupsFailingList) ItemGroups(context.Context, tenant.Scope) (map[string]string, error) {
	return nil, errors.New("group read failed")
}

func (l *groupsFailingList) SavePlannedLines(ctx context.Context, scope tenant.Scope, lines []shopping.PlannedLine, members []shopping.ShelfMember) error {
	l.saves++
	return l.Store.SavePlannedLines(ctx, scope, lines, members)
}

func seedFillableItem(env testEnv, now time.Time) {
	beginUsing(env.T, env.DB, now.Add(-29*24*time.Hour))
	createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-cyc", "Cycle", "item-cyc")
	insertConsumptionEvent(env.T, env.DB, "ce-cyc-1", "item-cyc", now.Add(-2*24*time.Hour))
}

func listLineCount(env testEnv) int {
	env.T.Helper()
	var n int
	if err := env.DB.QueryRow(`SELECT COUNT(*) FROM shopping_list_items`).Scan(&n); err != nil {
		env.T.Fatal(err)
	}
	return n
}

func fillRequest(env testEnv) Request[struct{}, struct{}] {
	return Request[struct{}, struct{}]{Context: tenant.WithScope(context.Background(), primaryScope(env.T, env.DB))}
}

// A fill that cannot read group membership or the trip counter must fail
// instead of saving planned lines built from missing data.
func TestShoppingListFillFailsWhenItsReadsFail(t *testing.T) {
	now := time.Now().UTC()
	idle := httpExchange{method: "GET", path: "/api/inventory", expectedStatus: http.StatusOK}
	runHandlerTests(t, []handlerTestCase{
		{
			name:         "group read failure saves nothing",
			setup:        func(env testEnv) { seedFillableItem(env, now) },
			httpExchange: idle,
			afterRequest: func(env testEnv) {
				list := &groupsFailingList{Store: shopping.NewStore(env.DB)}
				h := &ShoppingListFillHandler{ShoppingList: list, Pantry: inventory.NewPantry(env.DB), Supply: supply.Open(env.DB), DB: env.DB}
				if _, err := h.Handle(fillRequest(env)); err == nil {
					env.T.Fatal("fill succeeded without group data")
				}
				if list.saves != 0 || listLineCount(env) != 0 {
					env.T.Fatalf("a failed fill saved lines (saves=%d rows=%d)", list.saves, listLineCount(env))
				}
			},
		},
		{
			name:         "background refresh snapshot fails when groups cannot be read",
			setup:        func(env testEnv) { seedFillableItem(env, now) },
			httpExchange: idle,
			afterRequest: func(env testEnv) {
				snapshot := supplyPlanSnapshot(supply.Open(env.DB), inventory.NewPantry(env.DB), shopping.NewStore(closedDB(env.T)))
				lines, members, err := snapshot(context.Background(), primaryScope(env.T, env.DB), now)
				if err == nil {
					env.T.Fatalf("snapshot succeeded without group data: %v %v", lines, members)
				}
				working := supplyPlanSnapshot(supply.Open(env.DB), inventory.NewPantry(env.DB), shopping.NewStore(env.DB))
				if lines, _, err := working(context.Background(), primaryScope(env.T, env.DB), now); err != nil || len(lines) != 1 {
					env.T.Fatalf("working snapshot: %v lines %v", err, lines)
				}
			},
		},
		{
			name:         "trip counter read failure saves nothing",
			setup:        func(env testEnv) { seedFillableItem(env, now) },
			httpExchange: idle,
			afterRequest: func(env testEnv) {
				store := shopping.NewStore(env.DB)
				broken := closedDB(env.T)
				h := &ShoppingListFillHandler{ShoppingList: store, Shopping: store, Pantry: inventory.NewPantry(env.DB), Supply: supply.Open(env.DB), DB: broken}
				if _, err := h.Handle(fillRequest(env)); err == nil {
					env.T.Fatal("fill succeeded without the trip counter")
				}
				if n := listLineCount(env); n != 0 {
					env.T.Fatalf("a failed fill saved %d lines", n)
				}
				h.DB = env.DB
				if _, err := h.Handle(fillRequest(env)); err != nil {
					env.T.Fatal(err)
				}
				if n := listLineCount(env); n != 1 {
					env.T.Fatalf("a working fill saved %d lines, want 1", n)
				}
			},
		},
	})
}

func closedDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := app.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	return db
}
