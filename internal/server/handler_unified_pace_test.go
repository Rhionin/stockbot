package server

import (
	"net/http"
	"testing"
	"time"
)

// One pace feeds both the History page and the shopping list.
func TestUnifiedPace(t *testing.T) {
	now := time.Now().UTC()
	day := 24 * time.Hour
	firstStarted := now.Add(-62 * day).UTC().Format(time.RFC3339)

	tests := []handlerTestCase{
		{
			name: "three uses over two months set the pace and the par, on History and on the list",
			setup: func(env testEnv) {
				started := now.Add(-62 * day)
				beginUsing(env.T, env.DB, started)
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-pb", "Peanut butter", "item-pb")
				for i, d := range []int{11, 28, 56} {
					insertConsumptionEvent(env.T, env.DB, []string{"pb-1", "pb-2", "pb-3"}[i], "item-pb", started.Add(time.Duration(d)*day))
				}
				for _, d := range []int{15, 37, 58} {
					insertStockIn(env.T, env.DB, "prod-pb", started.Add(time.Duration(d)*day))
				}
			},
			httpExchange: httpExchange{
				method:         http.MethodGet,
				path:           "/api/items/item-pb/history",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.pace.known", value: true},
					{path: "$.pace.daysBetweenUses", value: 20.7},
					{path: "$.pace.usesSoFar", value: float64(3)},
					{path: "$.pace.usesNeeded", value: float64(3)},
					{path: "$.pace.trackingSince", value: firstStarted},
					{path: "$.pace.windowStart", value: firstStarted},
					{path: "$.pace.windowDays", value: float64(62)},
					{path: "$.pace.windowCount", value: float64(3)},
					{path: "$.reason.kind", value: "rate"},
					{path: "$.reason.target", value: float64(5)},
					{path: "$.reason.onHand", value: float64(1)},
					{path: "$.reason.buy", value: float64(4)},
				},
			},
			afterRequest: exchanges(httpExchange{
				method:         http.MethodPost,
				path:           "/api/shopping-list/fill",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-pb"},
					{path: "$[0].quantity", value: float64(4)},
					{path: "$[0].note", value: "about 2 a month, so 5 for 3 months."},
				},
			}),
		},
		{
			name: "restocking one of two used units still owes the other",
			setup: func(env testEnv) {
				started := now.Add(-29 * day)
				beginUsing(env.T, env.DB, started)
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-oats", "Oats", "item-oats")
				insertConsumptionEvent(env.T, env.DB, "oats-1", "item-oats", now.Add(-10*day))
				insertConsumptionEvent(env.T, env.DB, "oats-2", "item-oats", now.Add(-9*day))
				insertStockIn(env.T, env.DB, "prod-oats", now.Add(-8*day))
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				path:           "/api/shopping-list/fill",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-oats"},
					{path: "$[0].quantity", value: float64(1)},
					{path: "$[0].note", value: "replacing 1 you used"},
				},
			},
			afterRequest: exchanges(httpExchange{
				method:         http.MethodGet,
				path:           "/api/items/item-oats/history",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.pace.known", value: false},
					{path: "$.pace.usesSoFar", value: float64(2)},
					{path: "$.pace.usesNeeded", value: float64(3)},
					{path: "$.reason.kind", value: "replace"},
					{path: "$.reason.owed", value: float64(1)},
				},
			}),
		},
		{
			name: "three uses in the first two days are spread over two weeks",
			setup: func(env testEnv) {
				beginUsing(env.T, env.DB, now.Add(-2*day))
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-soda", "Soda", "item-soda")
				for _, id := range []string{"soda-1", "soda-2", "soda-3"} {
					insertConsumptionEvent(env.T, env.DB, id, "item-soda", now.Add(-day))
				}
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				path:           "/api/shopping-list/fill",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-soda"},
					{path: "$[0].quantity", value: float64(19)},
					{path: "$[0].note", value: "about 7 a month, so 20 for 3 months."},
				},
			},
		},
		{
			name: "an item with enough on hand adds no line and no reason to the list",
			setup: func(env testEnv) {
				started := now.Add(-62 * day)
				beginUsing(env.T, env.DB, started)
				createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-rice", "Rice", "item-rice")
				setSupplyQuantity(env.T, env.DB, "prod-rice", 1)
			},
			httpExchange: httpExchange{
				method:         http.MethodPost,
				path:           "/api/shopping-list/fill",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0]", absent: true},
				},
			},
			afterRequest: exchanges(httpExchange{
				method:         http.MethodGet,
				path:           "/api/items/item-rice/history",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.reason.kind", value: "fixed"},
					{path: "$.reason.buy", value: float64(0)},
				},
			}),
		},
	}
	runHandlerTests(t, tests)
}
